const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");

//update a screen
router.patch("/:id", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const screenId = Number(req.params.id);
    if (!Number.isInteger(screenId)) {
        return res.status(400).json({ message: "Invalid screen ID" });
    }
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({ message: "Unauthorized" });
    }
    const updates = [];
    const values = [];
    let idx = 1;
    if (req.body.name !== undefined) {
        const name = req.body.name;
        if (typeof name !== "string" || name.trim().length === 0) {
            return res.status(400).json({ message: "Invalid screen name" });
        }
        updates.push(`name = $${idx++}`);
        values.push(name.trim());
    }
    if (req.body.total_seats !== undefined) {
        const seatCheck = await pool.query(`
            SELECT id
            FROM seats
            WHERE screen_id = $1
            LIMIT 1`, [screenId]);
        if (seatCheck.rows.length > 0) {
            return res.status(409).json({
                message: "Cannot update total seats once seats are created for this screen"
            });
        }
        const totalSeats = Number(req.body.total_seats);
        if (!Number.isInteger(totalSeats) || totalSeats <= 0) {
            return res.status(400).json({ message: "Invalid total seats" });
        }
        updates.push(`total_seats = $${idx++}`);
        values.push(totalSeats);
    }
    if (req.body.is_active !== undefined) {
        const isActive = req.body.is_active;
        if (typeof isActive !== "boolean") {
            return res.status(400).json({ message: "Invalid is_active value" });
        }
        updates.push(`is_active = $${idx++}`);
        values.push(isActive);
    }
    if (updates.length === 0) {
        return res.status(400).json({ message: "No fields provided to update" });
    }
    values.push(screenId, ownerId);
    try {
        //checking if theater is active 
        const theaterRes = await pool.query(`
            SELECT t.id,t.status
            FROM screens s
            JOIN theaters t ON s.theater_id = t.id
            WHERE s.id = $1
                AND t.owner_id = $2`, [screenId, ownerId]);
        if (theaterRes.rows.length === 0) {
            return res.status(404).json({ message: "Theater not found or doesn't belong to owner" });
        }
        if (theaterRes.rows[0].status === "SUSPENDED" || theaterRes.rows[0].status === "REJECTED") {
            return res.status(403).json({ message: "Forbidden: Theater is not editable in its current status" });
        }
        const updateQuery = `
            UPDATE screens s
            SET ${updates.join(", ")}
            FROM theaters t
            WHERE s.id = $${idx++}
                AND s.theater_id = t.id
                AND t.owner_id = $${idx++}
            RETURNING s.id,s.name,s.total_seats,s.is_active`;
        const updateRes = await pool.query(updateQuery, values);
        if (updateRes.rows.length === 0) {
            return res.status(404).json({ message: "Screen not found or doesn't belong to owner" });
        }
        return res.status(200).json({
            success: true,
            message: "Screen updated successfully",
            screen: updateRes.rows[0]
        });
    } catch (error) {
        // unique (theater_id, name)
        if (error.code === "23505") {
            return res.status(409).json({
                message: "Screen name already exists in this theater",
            });
        }
        console.error("Error updating screen:", error);
        return res.status(500).json({ message: "Internal server error" });
    }
});

//add seats to a screen
router.post("/:id/seats", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const screenId = Number(req.params.id);
    if (!Number.isInteger(screenId)) {
        return res.status(400).json({ message: "Invalid screen ID" })
    }
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({ message: "Unauthorized" })
    }
    try {
        //checking if owner is trying to add seats to a screen that doesn't belong to them
        const screenRes = await pool.query(`
            SELECT s.id, s.total_seats, t.status
            FROM screens s
            JOIN theaters t ON s.theater_id = t.id
            WHERE s.id = $1
                AND t.owner_id = $2`, [screenId, ownerId])
        if (screenRes.rows.length === 0) {
            return res.status(400).json({ message: "Screen not found or doesn't belong to owner" })
        }
        if (screenRes.rows[0].status === "SUSPENDED" || screenRes.rows[0].status === "REJECTED") {
            return res.status(403).json({ message: "Forbidden: Screen is not editable in its current status" })
        }
        const totalSeats = Number(screenRes.rows[0].total_seats);
        if (!Number.isInteger(totalSeats) || totalSeats <= 0) {
            return res.status(400).json({ message: "Invalid total seats" })
        }
        //checking if seats already exist for this screen
        const seatCheck = await pool.query(`
            SELECT id
            FROM seats
            WHERE screen_id = $1
            LIMIT 1`, [screenId])
        if (seatCheck.rows.length > 0) {
            return res.status(409).json({ message: "Seats already exist for this screen" })
        }
        //checking if there is any show scheduled for this screen
        const showRes = await pool.query(`
            SELECT id
            FROM shows
            WHERE screen_id = $1
                AND status = 'SCHEDULED'
            LIMIT 1`, [screenId])
        if (showRes.rows.length > 0) {
            return res.status(409).json({ message: "Cannot add seats to a screen with shows scheduled" })
        }

        // ===== INSERT SEATS =====
        const { seats } = req.body;

        if (!Array.isArray(seats) || seats.length === 0) {
            return res.status(400).json({ message: "Seats array is required" });
        }

        // validate seat count
        if (seats.length > totalSeats) {
            return res.status(400).json({
                message: `Seat count exceeds screen capacity (${totalSeats})`
            });
        }

        // validate seats + check duplicates in request
        const allowedTypes = new Set(["REGULAR", "PREMIUM", "RECLINER"]);
        const seenSeatNumbers = new Set();

        for (const seat of seats) {
            if (
                !seat.seat_number ||
                typeof seat.seat_number !== "string" ||
                seat.seat_number.trim().length === 0
            ) {
                return res.status(400).json({ message: "Invalid seat_number" });
            }

            if (!allowedTypes.has(seat.seat_type)) {
                return res.status(400).json({
                    message: `Invalid seat_type for seat ${seat.seat_number}`
                });
            }

            if (seenSeatNumbers.has(seat.seat_number)) {
                return res.status(400).json({
                    message: `Duplicate seat number in request: ${seat.seat_number}`
                });
            }

            seenSeatNumbers.add(seat.seat_number);
        }

        // bulk insert seats (transaction)
        const client = await pool.connect();
        try {
            await client.query("BEGIN");

            const placeholders = [];
            const values = [];

            seats.forEach((seat, i) => {
                const base = i * 3;
                placeholders.push(`($${base + 1}, $${base + 2}, $${base + 3})`);
                values.push(
                    screenId,
                    seat.seat_number.trim(),
                    seat.seat_type
                );
            });

            const insertQuery = `
                INSERT INTO seats (screen_id, seat_number, seat_type)
                VALUES ${placeholders.join(", ")}
                RETURNING id, seat_number, seat_type`;

            const insertRes = await client.query(insertQuery, values);

            await client.query("COMMIT");

            return res.status(201).json({
                success: true,
                message: "Seats created successfully",
                seats: insertRes.rows
            });
        } catch (err) {
            await client.query("ROLLBACK");

            // unique (screen_id, seat_number)
            if (err.code === "23505") {
                return res.status(409).json({
                    message: "Duplicate seat number already exists for this screen"
                });
            }

            console.error("Error inserting seats:", err);
            return res.status(500).json({ message: "Internal server error" });
        } finally {
            client.release();
        }

    } catch (error) {
        console.error("Error adding seats:", error)
        return res.status(500).json({ message: "Internal server error" })
    }
});

//get seats of a screen
router.get("/:id/seats", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const screenId = Number(req.params.id);
    if (!Number.isInteger(screenId)) {
        return res.status(400).json({ message: "Invalid screen ID" })
    }
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({ message: "Unauthorized" })
    }
    try {
        const screenRes = await pool.query(`
            SELECT 1
            FROM screens s
            JOIN theaters t ON s.theater_id = t.id
            WHERE s.id = $1
                AND t.owner_id = $2`, [screenId, ownerId])
        if (screenRes.rows.length === 0) {
            return res.status(404).json({ message: "Screen not found" })
        }
        const seatRes = await pool.query(`
            SELECT id, seat_number, seat_type
            FROM seats
            WHERE screen_id = $1`, [screenId])
        if (seatRes.rows.length === 0) {
            return res.status(404).json({ message: "Seats not found for this screen" })
        }
        return res.status(200).json({
            success: true,
            message: "Seats fetched successfully",
            seats: seatRes.rows
        })
    } catch (error) {
        console.error("Error fetching seats:", error)
        return res.status(500).json({ message: "Internal server error" })
    }
})
module.exports = router;