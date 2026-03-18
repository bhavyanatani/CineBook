const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");

// get all bookings
router.get("/bookings", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    const client = await pool.connect();
    try {
        const result = await client.query(`
            SELECT 
                b.id AS booking_id,
                u.name AS user_name,
                b.booking_time,
                b.total_amount,
                b.status,
                m.title AS movie_title,
                t.name AS theater_name,
                s.show_time
            FROM bookings b
            JOIN users u ON b.user_id = u.id
            JOIN shows s ON b.show_id = s.id
            JOIN movies m ON s.movie_id = m.id
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id
            ORDER BY b.booking_time DESC
        `);
        return res.status(200).json({
            success: true,
            message: "Bookings fetched successfully",
            data: result.rows
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    } finally {
        client.release();
    }
});

// get details about a booking
router.get("/:id/bookings", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    const bookingId = Number(req.params.id);
    if (!Number.isInteger(bookingId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid booking ID"
        });
    }
    const client = await pool.connect();
    try {
        const result = await client.query(`
            SELECT 
                b.id AS booking_id,
                u.name AS user_name,
                u.email AS user_email,
                u.account_status,
                b.booking_time,
                b.total_amount,
                b.status,
                m.title AS movie_title,
                t.name AS theater_name,
                s.show_time,
                s.price_regular,
                s.price_premium,
                s.price_recliner
            FROM bookings b
            JOIN users u ON b.user_id = u.id
            JOIN shows s ON b.show_id = s.id
            JOIN movies m ON s.movie_id = m.id
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id
            WHERE b.id = $1
        `, [bookingId]);
        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Booking not found"
            });
        }
        return res.status(200).json({
            success: true,
            message: "Booking details fetched successfully",
            data: result.rows[0]
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    } finally {
        client.release();
    }
});

// get all payments
router.get("/payments", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    const client = await pool.connect();
    try {
        const result = await client.query(`
            SELECT 
                p.id AS payment_id,
                p.booking_id,
                p.amount,
                p.payment_time,
                p.payment_method,
                p.status,
                u.name AS user_name,
                m.title AS movie_title,
                t.name AS theater_name,
                s.show_time
            FROM payments p
            JOIN bookings b ON p.booking_id = b.id
            JOIN users u ON b.user_id = u.id
            JOIN shows s ON b.show_id = s.id
            JOIN movies m ON s.movie_id = m.id
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id
            ORDER BY p.payment_time DESC
        `);
        return res.status(200).json({
            success: true,
            message: "Payments fetched successfully",
            data: result.rows
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    } finally {
        client.release();
    }
});

// get revenue from date range
router.get("/revenue", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    const { from, to } = req.query;
    const client = await pool.connect();
    try {
        const result = await client.query(`
            SELECT 
                SUM(p.amount) AS total_revenue,
                COUNT(p.id) AS total_payments,
                COUNT(DISTINCT b.user_id) AS total_users
            FROM payments p
            JOIN bookings b ON p.booking_id = b.id
            WHERE p.payment_time BETWEEN $1 AND $2
              AND p.status = 'SUCCESS'
        `, [from, to]);
        return res.status(200).json({
            success: true,
            message: "Revenue fetched successfully",
            data: result.rows[0]
        });
    } catch (err) {
        console.error(err);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    } finally {
        client.release();
    }
});

module.exports = router;
