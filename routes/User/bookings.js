const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");

// initiate a booking
router.post("/:id/create-booking", authenticate, authorizeRoles("USER"), isActive, async (req, res) => {
    const client = await pool.connect();
    const { id } = req.params;
    if (!Number.isInteger(Number(id))) {
        return res.status(400).json({
            success: false,
            message: "Invalid show id"
        });
    }
    const { seatIds } = req.body;
    const userId = req.user.id;
    if (!Array.isArray(seatIds) || seatIds.length === 0) {
        return res.status(400).json({
            success: false,
            message: "seatIds must be a non-empty array"
        });
    }
    try {

        await client.query("BEGIN");

        // checking show time
        const showResult = await client.query(
            "SELECT show_time, status, is_active FROM shows WHERE id = $1",
            [id]
        );

        if (showResult.rowCount === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Show not found"
            });
        }

        const show = showResult.rows[0];

        // show must be active + scheduled
        if (show.status !== "SCHEDULED" || show.is_active === false) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Booking not allowed for this show"
            });
        }

        const showTime = new Date(show.show_time);
        const currentTime = new Date();

        const minutesFromStart = (currentTime - showTime) / (1000 * 60);

        // if show hasn't started yet, booking is allowed
        // if show started, booking allowed only till +10 minutes
        if (minutesFromStart > 10) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Booking not allowed after 10 minutes from show start time"
            });
        }

        // checking if the seats are locked or not
        const { rows } = await client.query(
            `SELECT seat_id
            FROM show_seats
            WHERE show_id = $1
                AND seat_id = ANY($2)
                AND status = 'LOCKED'
                AND locked_until > NOW()
                AND locked_by = $3
            FOR UPDATE
            `,
            [id, seatIds, userId]
        );
        if (rows.length !== seatIds.length) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "One or more seats are not locked"
            });
        }

        // calculating the total amount
        const amountQuery = `
            SELECT SUM(
                CASE
                    WHEN s.seat_type = 'REGULAR' THEN sh.price_regular
                    WHEN s.seat_type = 'PREMIUM' THEN sh.price_premium
                    WHEN s.seat_type = 'RECLINER' THEN sh.price_recliner
                END
            ) AS total_amount
            FROM seats s
            JOIN show_seats ss ON ss.seat_id = s.id
            JOIN shows sh ON sh.id = ss.show_id
            WHERE ss.show_id = $1
              AND ss.seat_id = ANY($2)
        `;
        const amountResult = await client.query(amountQuery, [id, seatIds]);
        const totalAmount = amountResult.rows[0].total_amount;
        if (!totalAmount) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Failed to calculate total amount"
            });
        }

        // booking the seats
        const bookingQuery = `
        INSERT INTO bookings(user_id,show_id,status,total_amount)
        VALUES($1,$2,'PENDING',$3)
        RETURNING id;
        `;
        const bookingResult = await client.query(bookingQuery, [userId, id, totalAmount]);
        const bookingId = bookingResult.rows[0].id;
        await client.query(`
            INSERT INTO booking_seats(booking_id,seat_id)
            SELECT $1, UNNEST($2::int[])
            `,
            [bookingId, seatIds]
        );
        await client.query("COMMIT");
        return res.status(200).json({
            success: true,
            message: "Booking started successfully",
            bookingId: bookingId
        });

    } catch (error) {
        console.error("Error creating booking:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    } finally {
        client.release();
    }
});

// create a payment
router.post("/:id/create-payment", authenticate, authorizeRoles("USER"), isActive, async (req, res) => {
    const { id } = req.params;
    if (!Number.isInteger(Number(id))) {
        return res.status(400).json({
            success: false,
            message: "Invalid booking id"
        });
    }
    const userId = req.user.id;
    const { paymentMethod } = req.body;
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        // checking if booking exists and is not expired
        const bookingQuery = `
            SELECT id, total_amount
            FROM bookings
            WHERE id = $1
              AND user_id = $2
              AND status = 'PENDING'
              AND booking_time + INTERVAL '10 minutes' > NOW()
            FOR UPDATE;
        `;

        const result = await client.query(bookingQuery, [id, userId]);

        if (result.rowCount === 0) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Booking not found, expired, or already paid"
            });
        }

        const amount = result.rows[0].total_amount;

        // create payment
        const paymentQuery = `
            INSERT INTO payments(booking_id, user_id, payment_method, amount, status)
            VALUES ($1, $2, $3, $4, 'INITIATED')
            RETURNING id;
        `;

        await client.query(paymentQuery, [id, userId, paymentMethod, amount]);

        await client.query("COMMIT");

        return res.status(200).json({
            success: true,
            message: "Payment initiated successfully"
        });

    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Error creating payment:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    } finally {
        client.release();
    }
});

// cancel a booking
router.post("/:id/cancel", authenticate, authorizeRoles("USER"), isActive, async (req, res) => {
    const { id } = req.params;
    if (!Number.isInteger(Number(id))) {
        return res.status(400).json({
            success: false,
            message: "Invalid booking id"
        });
    }
    const userId = req.user.id;
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const bookingQuery = `
            SELECT b.id, b.status, s.show_time, b.show_id
            FROM bookings b
            JOIN shows s ON s.id = b.show_id
            WHERE b.user_id = $1 AND b.id = $2
            FOR UPDATE
        `;
        const result = await client.query(bookingQuery, [userId, id]);

        if (result.rowCount === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Booking not found"
            });
        }

        const booking = result.rows[0];

        if (booking.status !== 'CONFIRMED') {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Only confirmed bookings can be cancelled"
            });
        }

        if (new Date(booking.show_time) <= new Date()) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Booking cannot be cancelled after show start"
            });
        }

        await client.query(
            `UPDATE bookings SET status = 'CANCELLED' WHERE id = $1`,
            [id]
        );

        await client.query(
            `
            UPDATE show_seats ss
            SET status = 'AVAILABLE',
                locked_until = NULL,
                locked_by = NULL
            FROM booking_seats bs
            WHERE bs.booking_id = $1
              AND bs.seat_id = ss.seat_id
              AND ss.show_id = $2
            `,
            [id, booking.show_id]
        );

        await client.query("COMMIT");

        return res.status(200).json({
            success: true,
            message: "Booking cancelled successfully"
        });
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Error cancelling booking:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    } finally {
        client.release();
    }
});

module.exports = router;
