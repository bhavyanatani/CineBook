const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");

// get all theaters
router.get("/", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    try {
        const { rows } = await pool.query(`
            SELECT t.id, t.name, c.name AS city_name, u.name AS owner_name, t.status, t.address
            FROM theaters t
            JOIN cities c ON t.city_id = c.id
            JOIN users u ON t.owner_id = u.id
            ORDER BY t.id
        `);
        return res.status(200).json({
            success: true,
            data: rows
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
});

// update theater status
router.patch("/:id", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    const theaterId = Number(req.params.id);
    if (!Number.isInteger(theaterId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid theater id"
        });
    }
    const { status } = req.body;
    const validStatus = ["APPROVED", "REJECTED", "SUSPENDED"];
    if (!validStatus.includes(status)) {
        return res.status(400).json({
            success: false,
            message: "Invalid status"
        });
    }
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        // checking if theater exists or not
        const theaterRes = await client.query(`
            SELECT id, owner_id, status FROM theaters WHERE id = $1 FOR UPDATE
            `, [theaterId]);
        if (theaterRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Theater not found"
            });
        }
        const theaterStatus = theaterRes.rows[0].status;
        const ownerId = theaterRes.rows[0].owner_id;
        // illegal transitions
        if (theaterStatus === "REJECTED") {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Rejected theater cannot change status"
            });
        }

        if (theaterStatus === status) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: `Theater is already ${status.toLowerCase()}`
            });
        }
        if (status === "APPROVED") {
            // checking owner status
            const ownerRes = await client.query(`
                SELECT id FROM users WHERE id = $1 AND account_status = 'ACTIVE' AND role = 'THEATER_OWNER'
                `, [ownerId]);
            if (ownerRes.rows.length === 0) {
                await client.query("ROLLBACK");
                return res.status(400).json({
                    success: false,
                    message: "Owner is not active"
                });
            }

            // checking if theater has enough data or not
            const theaterDataRes = await client.query(`
                SELECT name, city_id, address FROM theaters WHERE id = $1`, [theaterId]);
            const theaterData = theaterDataRes.rows[0];
            if (!theaterData.name || !theaterData.city_id || !theaterData.address) {
                await client.query("ROLLBACK");
                return res.status(400).json({
                    success: false,
                    message: "Theater is not having enough data"
                });
            }
        } else if (status === "SUSPENDED") {
            // checking if shows exist or not
            const showRes = await client.query(`
                SELECT 1
                FROM shows s
                JOIN screens sc ON s.screen_id = sc.id
                WHERE sc.theater_id = $1
                    AND s.status = 'SCHEDULED'
                `, [theaterId]);
            if (showRes.rows.length > 0) {
                await client.query("ROLLBACK");
                return res.status(400).json({
                    success: false,
                    message: "Theater has shows so can't be suspended"
                });
            }
        }
        // updating theater status
        await client.query(`
            UPDATE theaters SET status = $1 WHERE id = $2`,
            [status, theaterId]);
        await client.query("COMMIT");
        return res.status(200).json({
            success: true,
            message: `Theater ${status.toLowerCase()} successfully`
        });
    } catch (error) {
        await client.query("ROLLBACK");
        console.error(error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    } finally {
        client.release();
    }
});

module.exports = router;
