const express = require("express");
const router = express.Router();
const { query } = require("../../db");
const jwt = require("jsonwebtoken");
const bcrypt = require("bcrypt");
const JWT_SECRET = process.env.JWT_SECRET;
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");

// signup
router.post("/signup", async (req, res) => {
    try {
        const { name, email, password } = req.body;

        if (!name || !email || !password) {
            return res.status(400).json({
                success: false,
                message: "Bad request"
            });
        }

        const { rows: existingUsers } = await query(
            "SELECT id FROM users WHERE email = $1",
            [email]
        );

        if (existingUsers.length !== 0) {
            return res.status(400).json({
                success: false,
                message: "User already exists"
            });
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        const { rows } = await query(
            "INSERT INTO users (name,email,password_hash) VALUES ($1,$2,$3) RETURNING id",
            [name, email, hashedPassword]
        );

        return res.status(201).json({
            success: true,
            message: "User registered successfully. Please login.",
        });

    } catch (error) {
        console.error(error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
});

// login route
router.post("/login", async (req, res) => {
    try {
        const { email, password } = req.body;
        if (!email || !password) {
            return res.status(400).json({
                success: false,
                message: "Bad request"
            });
        }
        const { rows: users } = await query("SELECT id, name, email, password_hash, role, account_status FROM users WHERE email = $1", [email]);
        if (users.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Email or password is incorrect"
            });
        }
        const user = users[0];
        const isPasswordValid = await bcrypt.compare(password, user.password_hash);
        if (!isPasswordValid) {
            return res.status(400).json({
                success: false,
                message: "Email or password is incorrect"
            });
        }
        if (user.account_status === "BLOCKED") {
            return res.status(403).json({
                success: false,
                message: "Account blocked"
            });
        }
        const token = jwt.sign({ user: { id: user.id, role: user.role } }, JWT_SECRET, { expiresIn: "1h" });
        return res.status(200).json({
            success: true,
            message: "Login successful",
            token,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role
            }
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
});

//get user details
router.get("/user", authenticate, authorizeRoles("USER"), async (req, res) => {
    const userId = req.user.id;
    try {
        const { rows: users } = await query(
            `SELECT id, name, email, role, created_at, account_status FROM users WHERE id = $1`,
            [userId]
        );
        if (users.length === 0) {
            return res.status(404).json({
                success: false,
                message: "User not found"
            });
        }
        const user = users[0];
        const id = user.id;
        const { rows: bookings } = await query(
            `SELECT * FROM bookings WHERE user_id = $1`,
            [id]
        );
        return res.status(200).json({
            success: true,
            message: "User found",
            UserDetails: user,
            Bookings: bookings
        });
    } catch (error) {
        console.error(error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
});

// apply for theater owner role
router.post("/apply-theater-owner", authenticate, authorizeRoles("USER"), isActive, async (req, res) => {
    const userId = Number(req.user.id);
    if (!Number.isInteger(userId)) {
        return res.status(401).json({
            success: false,
            message: "Unauthorized"
        });
    }
    try {
        // Check if a pending request already exists
        const existingRes = await query(`
                SELECT 1
                FROM theater_owner_requests
                WHERE user_id = $1
                  AND status = 'PENDING'
                LIMIT 1
            `, [userId]);

        if (existingRes.rows.length > 0) {
            return res.status(409).json({
                success: false,
                message: "You already have a pending request"
            });
        }

        // Insert new request
        await query(`
                INSERT INTO theater_owner_requests (user_id, status)
                VALUES ($1, 'PENDING')
            `, [userId]);

        return res.status(201).json({
            success: true,
            message: "Application submitted successfully"
        });

    } catch (error) {
        console.error("Error applying for theater owner:", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
});

module.exports = router;
