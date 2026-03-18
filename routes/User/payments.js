const express = require("express");
const router = express.Router();
const { pool } = require("../../db");

//Confirming the payment
router.post("/webhook", async (req, res) => {
    const { bookingId, paymentId, status } = req.body;
    if (!bookingId || !paymentId || !status) {
        return res.status(400).json({
            success: false,
            message: "All fields are required"
        })
    }
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        //Locking the booking for update
        const bookingResult = await client.query(
            `SELECT id, show_id, status, booking_time
            FROM bookings
            WHERE id = $1
            FOR UPDATE
            `,
            [bookingId]
        )
        if (bookingResult.rowCount === 0) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Booking not found"
            })
        }
        const booking = bookingResult.rows[0];

        //Locking the payment
        const paymentResult = await client.query(
            `SELECT id, booking_id, status
            FROM payments
            WHERE booking_id = $1
            FOR UPDATE
            `,
            [bookingId]
        )
        if (paymentResult.rowCount === 0) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Payment not found"
            })
        }
        const payment = paymentResult.rows[0];
        if (payment.status !== "INITIATED") {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Payment is not in INITIATED state"
            })
        };

        //checking the booking expired or not
        const isExpired = Date.now() - new Date(booking.booking_time).getTime() > 10 * 60 * 1000;

        //Case-1 Payment Failed
        if (status === "FAILED") {
            //updating payments table
            await client.query(
                `UPDATE payments
                SET status = 'FAILED'
                WHERE id = $1`,
                [paymentId]
            );
            //updating bookings table
            await client.query(
                `UPDATE bookings
                SET status = 'EXPIRED'
                WHERE id = $1`,
                [bookingId]
            );
            //releasing the seats
            await client.query(
                `UPDATE show_seats ss
                SET status = 'AVAILABLE',
                    locked_until = NULL,
                    locked_by = NULL
                FROM booking_seats bs
                WHERE bs.booking_id = $1
                    AND ss.seat_id = bs.seat_id
                    AND ss.show_id = $2`,
                [bookingId, booking.show_id]
            );
            await client.query("COMMIT");
            return res.status(200).json({
                success: true,
                message: "Payment failed and booking expired"
            })
        };

        //Case-2 Payment Success
        if (status === "SUCCESS") {
            //Late payment -> refund case
            if (booking.status !== "PENDING" || isExpired) {
                await client.query(
                    `UPDATE payments SET status = 'SUCCESS' WHERE id = $1`,
                    [paymentId]
                );

                await client.query(
                    `UPDATE bookings SET status = 'EXPIRED' WHERE id = $1`,
                    [bookingId]
                );
                //releasing the seats
                await client.query(
                    `UPDATE show_seats ss
                    SET status = 'AVAILABLE',
                        locked_until = NULL,
                        locked_by = NULL
                    FROM booking_seats bs
                    WHERE bs.booking_id = $1
                        AND ss.seat_id = bs.seat_id
                        AND ss.show_id = $2`,
                    [bookingId, booking.show_id]
                );
                await client.query("COMMIT");
                return res.status(200).json({
                    success: true,
                    message: "Payment successful but booking expired (refund case)"
                })
            }

            //Normal successful payment
            await client.query(
                `UPDATE payments
                SET status = 'SUCCESS'
                WHERE id = $1`,
                [paymentId]
            );
            await client.query(
                `UPDATE bookings
                SET status = 'CONFIRMED'
                WHERE id = $1`,
                [bookingId]
            );
            await client.query(
                `UPDATE show_seats ss
                SET status = 'BOOKED',
                    locked_until = NULL,
                    locked_by = NULL
                FROM booking_seats bs
                WHERE bs.booking_id = $1
                    AND ss.seat_id = bs.seat_id
                    AND ss.show_id = $2`,
                [bookingId, booking.show_id]
            );
            await client.query("COMMIT");
            return res.status(200).json({
                success: true,
                message: "Payment successful and booking confirmed"
            })
        }

    }
    catch (err) {
        await client.query("ROLLBACK");
        console.error("Error confirming payment:", err);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        })
    }
    finally {
        client.release();
    }
});

module.exports = router;