const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");

//get all bookings
router.get("/shows/:id/bookings", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const showId = Number(req.params.id);
    if (!Number.isInteger(showId)) {
        return res.status(400).json({ success: false, message: "Invalid show ID" });
    }

    try {
        // Ownership check
        const ownerRes = await pool.query(`
            SELECT s.id
            FROM shows s
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id
            WHERE s.id = $1
              AND t.owner_id = $2
            LIMIT 1
        `, [showId, ownerId]);

        if (ownerRes.rows.length === 0) {
            return res.status(403).json({
                success: false,
                message: "Forbidden: You do not own this show or show does not exist"
            });
        }

        // Fetch bookings
        const bookingsRes = await pool.query(`
            SELECT
                b.id AS booking_id,
                b.status AS booking_status,
                b.total_amount,
                b.booking_time,

                u.id AS user_id,
                u.name AS user_name,
                u.email AS user_email,

                s.show_time,
                s.status AS show_status,
                s.is_active AS show_is_active,

                m.title AS movie_title,
                sc.name AS screen_name,
                t.name AS theater_name,

                COALESCE(p.status, 'NO_PAYMENT') AS payment_status,
                p.payment_method,
                p.amount AS payment_amount,
                p.payment_time

            FROM bookings b
            JOIN users u ON b.user_id = u.id
            JOIN shows s ON b.show_id = s.id
            JOIN movies m ON s.movie_id = m.id
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id

            LEFT JOIN LATERAL (
                SELECT p2.status, p2.payment_method, p2.amount, p2.payment_time
                FROM payments p2
                WHERE p2.booking_id = b.id
                ORDER BY p2.payment_time DESC
                LIMIT 1
            ) p ON true

            WHERE b.show_id = $1
            ORDER BY b.booking_time DESC
        `, [showId]);

        // Fetch seat details for all bookings
        const seatRes = await pool.query(`
            SELECT
                bs.booking_id,
                st.seat_number,
                st.seat_type
            FROM booking_seats bs
            JOIN seats st ON bs.seat_id = st.id
            JOIN bookings b ON bs.booking_id = b.id
            WHERE b.show_id = $1
        `, [showId]);

        // Group seats by booking_id
        const seatMap = {};
        for (const row of seatRes.rows) {
            if (!seatMap[row.booking_id]) seatMap[row.booking_id] = [];
            seatMap[row.booking_id].push({
                seat_number: row.seat_number,
                seat_type: row.seat_type
            });
        }

        const bookings = bookingsRes.rows.map(b => ({
            booking_id: b.booking_id,
            booking_status: b.booking_status,
            total_amount: b.total_amount,
            booking_time: b.booking_time,

            user: {
                id: b.user_id,
                name: b.user_name,
                email: b.user_email
            },

            show: {
                show_time: b.show_time,
                status: b.show_status,
                is_active: b.show_is_active,
                movie_title: b.movie_title,
                screen_name: b.screen_name,
                theater_name: b.theater_name
            },

            payment: {
                status: b.payment_status,
                method: b.payment_method,
                amount: b.payment_amount,
                payment_time: b.payment_time
            },

            seats: seatMap[b.booking_id] || []
        }));

        return res.status(200).json({
            success: true,
            show_id: showId,
            bookings
        });

    } catch (error) {
        console.error("Error fetching show bookings:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
});

//get details of a particular booking
router.get("/bookings/:bookingId", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const bookingId = Number(req.params.bookingId);
    if (!Number.isInteger(bookingId)) {
        return res.status(400).json({ success: false, message: "Invalid booking ID" });
    }

    try {
        // Booking ownership check + booking details
        const bookingRes = await pool.query(`
            SELECT
                b.id AS booking_id,
                b.status AS booking_status,
                b.total_amount,
                b.booking_time,

                u.id AS user_id,
                u.name AS user_name,
                u.email AS user_email,

                s.id AS show_id,
                s.show_time,
                s.status AS show_status,
                s.is_active AS show_is_active,

                m.title AS movie_title,
                sc.name AS screen_name,
                t.name AS theater_name

            FROM bookings b
            JOIN users u ON b.user_id = u.id
            JOIN shows s ON b.show_id = s.id
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id
            JOIN movies m ON s.movie_id = m.id

            WHERE b.id = $1
              AND t.owner_id = $2
            LIMIT 1
        `, [bookingId, ownerId]);

        if (bookingRes.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Booking not found or does not belong to your theaters"
            });
        }

        const booking = bookingRes.rows[0];

        // Seats in booking
        const seatsRes = await pool.query(`
            SELECT
                st.id AS seat_id,
                st.seat_number,
                st.seat_type
            FROM booking_seats bs
            JOIN seats st ON bs.seat_id = st.id
            WHERE bs.booking_id = $1
        `, [bookingId]);

        // Payments for booking
        const paymentsRes = await pool.query(`
            SELECT
                id,
                payment_method,
                amount,
                payment_time,
                status
            FROM payments
            WHERE booking_id = $1
            ORDER BY payment_time DESC
        `, [bookingId]);

        return res.status(200).json({
            success: true,
            booking: {
                id: booking.booking_id,
                status: booking.booking_status,
                total_amount: booking.total_amount,
                booking_time: booking.booking_time,

                user: {
                    id: booking.user_id,
                    name: booking.user_name,
                    email: booking.user_email
                },

                show: {
                    id: booking.show_id,
                    show_time: booking.show_time,
                    status: booking.show_status,
                    is_active: booking.show_is_active,
                    movie_title: booking.movie_title,
                    screen_name: booking.screen_name,
                    theater_name: booking.theater_name
                },

                seats: seatsRes.rows,

                payments: paymentsRes.rows
            }
        });

    } catch (error) {
        console.error("Error fetching booking details:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
});

//get revenue
router.get("/revenue", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    const { from, to } = req.query;

    if (!from || !to) {
        return res.status(400).json({
            success: false,
            message: "from and to are required"
        });
    }

    const fromDate = new Date(from);
    const toDate = new Date(to);

    if (isNaN(fromDate.getTime()) || isNaN(toDate.getTime())) {
        return res.status(400).json({
            success: false,
            message: "Invalid from/to date format"
        });
    }

    if (fromDate > toDate) {
        return res.status(400).json({
            success: false,
            message: "from cannot be greater than to"
        });
    }

    try {
        const revenueRes = await pool.query(`
            SELECT
                COALESCE(SUM(p.amount), 0) AS total_revenue,
                COUNT(p.id) AS total_successful_payments
            FROM payments p
            JOIN bookings b ON p.booking_id = b.id
            JOIN shows s ON b.show_id = s.id
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id
            WHERE t.owner_id = $1
              AND p.status = 'SUCCESS'
              AND p.payment_time >= $2
              AND p.payment_time <= $3
        `, [ownerId, fromDate, toDate]);

        const bookingCountRes = await pool.query(`
            SELECT COUNT(b.id) AS total_bookings
            FROM bookings b
            JOIN shows s ON b.show_id = s.id
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id
            WHERE t.owner_id = $1
              AND b.booking_time >= $2
              AND b.booking_time <= $3
        `, [ownerId, fromDate, toDate]);

        return res.status(200).json({
            success: true,
            from: fromDate,
            to: toDate,
            revenue: {
                total_revenue: Number(revenueRes.rows[0].total_revenue),
                total_successful_payments: Number(revenueRes.rows[0].total_successful_payments),
                total_bookings: Number(bookingCountRes.rows[0].total_bookings)
            }
        });

    } catch (error) {
        console.error("Error fetching revenue:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
});


module.exports = router;
