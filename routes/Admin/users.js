const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");

// get all users
router.get("/users", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    try {
        const { rows } = await pool.query(`
            SELECT id, name, email, role, account_status FROM users WHERE role = 'USER' ORDER BY id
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

// get all theater owners
router.get("/theater-owners", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    try {
        const { rows } = await pool.query(`
            SELECT id, name, email, role, account_status FROM users WHERE role = 'THEATER_OWNER' ORDER BY id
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

// update user status
router.patch("/user/:id/status", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    const userId = Number(req.params.id);
    if (!Number.isInteger(userId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid user ID"
        });
    }
    const { status } = req.body;
    const validStatus = ["ACTIVE", "BLOCKED", "SUSPENDED"];
    if (!validStatus.includes(status)) {
        return res.status(400).json({
            success: false,
            message: "Invalid status"
        });
    }
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        // check user exits
        const userRes = await client.query(`
            SELECT id, account_status, role
            FROM users
            WHERE id = $1
            FOR UPDATE
        `, [userId]);
        if (userRes.rowCount === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "User not found"
            });
        }
        const currentStatus = userRes.rows[0].account_status;
        const role = userRes.rows[0].role;

        if (currentStatus === "BLOCKED") {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "Blocked users cannot be updated"
            });
        }

        if (currentStatus === status) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                message: "User is already in this status"
            });
        }
        if (role === "THEATER_OWNER" && status !== "ACTIVE") {
            await client.query(
                `UPDATE theaters
                SET status = 'SUSPENDED'
                WHERE owner_id = $1`,
                [userId]
            );

            if (status === "BLOCKED") {
                // cancel all shows of that theater owner
                await client.query(
                    `UPDATE shows
                    SET status = 'CANCELLED'
                    WHERE screen_id IN (
                        SELECT sc.id
                        FROM screens sc
                        JOIN theaters t ON sc.theater_id = t.id
                        WHERE t.owner_id = $1
                    )
                    AND status = 'SCHEDULED'`,
                    [userId]
                );
                // delete all bookings of that theater owner
                await client.query(`
                    UPDATE bookings
                    SET status = 'CANCELLED'
                    WHERE show_id IN (
                        SELECT s.id
                        FROM shows s
                        JOIN screens sc ON s.screen_id = sc.id
                        JOIN theaters t ON sc.theater_id = t.id
                        WHERE t.owner_id = $1
                    )
                    AND status IN ('PENDING', 'CONFIRMED')`,
                    [userId]
                );
                // change role to user
                await client.query(`
                    UPDATE users
                    SET role = 'USER'
                    WHERE id = $1`,
                    [userId]
                );
            }
        }
        await client.query(
            `UPDATE users
            SET account_status = $1
            WHERE id = $2`,
            [status, userId]
        );
        await client.query("COMMIT");
        return res.status(200).json({
            success: true,
            message: "User status updated successfully"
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

