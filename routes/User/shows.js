const express = require("express");
const router = express.Router();
const { query, pool } = require("../../db");
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");

// Getting seats for a show
router.get("/:id/seats", async (req, res) => {
    const { id } = req.params;
    if (!Number.isInteger(Number(id))) {
        return res.status(400).json({
            success: false,
            message: "Invalid show id"
        });
    }
    try {
        const { rows } = await query(
            `SELECT st.id, st.seat_number, st.seat_type, ss.status
            FROM show_seats ss
            JOIN seats st ON ss.seat_id = st.id
            WHERE ss.show_id = $1
            ORDER BY st.seat_number`,
            [id]
        );
        return res.status(200).json({
            success: true,
            data: rows
        });
    } catch (error) {
        console.error("Error fetching seats:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
});

// seat lock for a show
router.post("/:id/lock-seats", authenticate, authorizeRoles("USER"), isActive, async (req, res) => {
    const client = await pool.connect();
    const { id } = req.params;
    if (!Number.isInteger(Number(id))) {
        return res.status(400).json({
            success: false,
            message: "Invalid show id"
        });
    }
    const { seatIds } = req.body;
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


        // Checking the seats are available
        const { rows } = await client.query(
            `SELECT seat_id
            FROM show_seats 
            WHERE show_id = $1
                AND seat_id = ANY($2)
                AND (
                    status = 'BOOKED'
                    OR (status = 'LOCKED' AND locked_until > NOW())
              )
            FOR UPDATE`,
            [id, seatIds]
        );
        if (rows.length > 0) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "One or more seats are already booked or locked"
            });
        }

        // Locking seats
        const lockQuery = `
            UPDATE show_seats
            SET status  = 'LOCKED',
                locked_until = NOW() + INTERVAL '5 minutes',
                locked_by = $3
            WHERE show_id = $1
            AND seat_id = ANY($2)
            `;
        await client.query(lockQuery, [id, seatIds, req.user.id]);

        await client.query("COMMIT");

        return res.status(200).json({
            success: true,
            message: "Seats locked successfully"
        });
    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Error locking seats:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    } finally {
        client.release();
    }
});

module.exports = router;
