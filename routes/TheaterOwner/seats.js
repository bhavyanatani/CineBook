const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");

//update a seat
router.patch("/:id", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const seatId = Number(req.params.id);
    if (!Number.isInteger(seatId)) {
        return res.status(400).json({ message: "Invalid seat ID" })
    }
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({ message: "Unauthorized" })
    }
    const updates = [];
    const values = [];
    let idx = 1;
    const allowedFields = ["seat_number", "seat_type"];
    if (req.body.seat_type !== undefined) {
        const allowedTypes = ["REGULAR", "PREMIUM", "RECLINER"];
        if (!allowedTypes.includes(req.body.seat_type)) {
            return res.status(400).json({
                success: false,
                message: "Invalid seat_type"
            });
        }
    }

    if (req.body.seat_number !== undefined) {
        if (typeof req.body.seat_number !== "string" ||
            req.body.seat_number.trim().length === 0) {
            return res.status(400).json({
                success: false,
                message: "Invalid seat_number"
            });
        }
    }

    for (const field of allowedFields) {
        if (req.body[field]) {
            updates.push(`${field} = $${idx}`);
            values.push(req.body[field]);
            idx++;
        }
    }
    if (updates.length === 0) {
        return res.status(400).json({
            success: false,
            message: "No fields provided to update"
        })
    }
    values.push(seatId);
    const updateQuery = `
        UPDATE seats
        SET ${updates.join(", ")}
        WHERE id = $${idx}
        RETURNING *
    `;
    try {
        //check if seat exists and the screen belongs to owner
        const seatRes = await pool.query(`
            SELECT s.id,s.seat_number,s.seat_type,s.screen_id,t.status
            FROM seats s
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id
            WHERE s.id = $1
                AND t.owner_id = $2`, [seatId, ownerId])
        if (seatRes.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Seat not found"
            })
        }
        if (seatRes.rows[0].status === "SUSPENDED" || seatRes.rows[0].status === "REJECTED") {
            return res.status(409).json({
                success: false,
                message: "Cannot update seat as theater is not active"
            })
        }

        //check if any show exist in the screen
        const showRes = await pool.query(`
            SELECT 1
            FROM show_seats
            WHERE seat_id = $1
            LIMIT 1`, [seatId])
        if (showRes.rows.length > 0) {
            return res.status(409).json({
                success: false,
                message: "Cannot update seat as there is a show scheduled"
            })
        }
        const { rows } = await pool.query(updateQuery, values)
        return res.status(200).json({
            success: true,
            message: "Seat updated successfully",
            data: rows[0]
        })
    } catch (error) {
        if (error.code === "23505") {
            return res.status(409).json({
                success: false,
                message: "Seat number already exists in this screen"
            });
        }
        console.error("Error updating seat:", error)
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        })
    }
});

//delete a seat
router.delete("/:id", authenticate, authorizeRoles("THEATER_OWNER"), isActive, async (req, res) => {
    const seatId = Number(req.params.id);
    if (!Number.isInteger(seatId)) {
        return res.status(400).json({ message: "Invalid seat ID" })
    }
    const ownerId = Number(req.user.id);
    if (!Number.isInteger(ownerId)) {
        return res.status(401).json({ message: "Unauthorized" })
    }
    try {
        //check if seat exists and the screen belongs to owner
        const seatRes = await pool.query(`
            SELECT s.id,s.seat_number,s.seat_type,s.screen_id,t.status
            FROM seats s
            JOIN screens sc ON s.screen_id = sc.id
            JOIN theaters t ON sc.theater_id = t.id
            WHERE s.id = $1
                AND t.owner_id = $2`, [seatId, ownerId])
        if (seatRes.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Seat not found"
            })
        }
        if (seatRes.rows[0].status === "SUSPENDED" || seatRes.rows[0].status === "REJECTED") {
            return res.status(403).json({
                success: false,
                message: "Cannot delete seat as theater is not active"
            })
        }
        // delete only if not associated with any show
        const deleteRes = await pool.query(`
            DELETE FROM seats
            WHERE id = $1
              AND NOT EXISTS (
                  SELECT 1
                  FROM show_seats
                  WHERE seat_id = $1
              )
            RETURNING id, screen_id, seat_number, seat_type
        `, [seatId]);

        if (deleteRes.rows.length === 0) {
            return res.status(409).json({
                success: false,
                message: "Cannot delete seat as it is associated with a show"
            });
        }
        return res.status(200).json({
            success: true,
            message: "Seat deleted successfully",
            data: deleteRes.rows[0]
        })
    } catch (error) {
        console.error("Error deleting seat:", error)
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        })
    }
});

module.exports = router;