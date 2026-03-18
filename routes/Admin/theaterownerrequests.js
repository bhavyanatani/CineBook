const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");

// get all theater owner requests
router.get("/requests", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    try {
        const { rows } = await pool.query(`
            SELECT t.id, u.id AS user_id, u.name AS user_name, u.email, u.role, u.account_status AS user_status, t.status, t.requested_at 
            FROM theater_owner_requests t
            JOIN users u ON t.user_id = u.id
            WHERE t.status = 'PENDING'
            ORDER BY t.requested_at DESC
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

// update the status
router.patch("/requests/:id", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    const requestId = Number(req.params.id);
    if (!Number.isInteger(requestId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid request id"
        });
    }
    const { status } = req.body;
    const validStatus = ["APPROVED", "REJECTED"];
    if (!validStatus.includes(status)) {
        return res.status(400).json({
            success: false,
            message: "Invalid status"
        });
    }
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        // checking if request exist or not and in pending state
        const requestRes = await client.query(`
            SELECT * FROM theater_owner_requests WHERE id = $1 AND status = 'PENDING' FOR UPDATE
        `, [requestId]);
        if (requestRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Request not found or already processed"
            });
        }
        const userId = requestRes.rows[0].user_id;
        if (status === "APPROVED") {
            // checking user status
            const userRes = await client.query(`
                SELECT * FROM users WHERE id = $1 AND account_status = 'ACTIVE'
            `, [userId]);
            if (userRes.rows.length === 0) {
                await client.query("ROLLBACK");
                return res.status(404).json({
                    success: false,
                    message: "User not found or not active"
                });
            }

            await client.query(`
                UPDATE theater_owner_requests
                SET status = $1,
                    reviewed_at = CURRENT_TIMESTAMP,
                    reviewed_by = $2
                WHERE id = $3
            `, [status, req.user.id, requestId]);

            await client.query(`
                UPDATE users
                SET role = 'THEATER_OWNER'
                WHERE id = $1
            `, [userId]);
        } else {
            await client.query(`
                UPDATE theater_owner_requests
                SET status = $1,
                    reviewed_at = CURRENT_TIMESTAMP,
                    reviewed_by = $2
                WHERE id = $3
            `, [status, req.user.id, requestId]);
        }
        await client.query("COMMIT");
        return res.status(200).json({
            success: true,
            message: "Request updated successfully"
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
