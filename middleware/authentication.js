const jwt = require('jsonwebtoken');
const JWT_SECRET = process.env.JWT_SECRET;
const { pool } = require("../db");
module.exports = async (req, res, next) => {
    const authToken = req.header("authToken");

    if (!authToken) {
        return res.status(401).json({
            success: false,
            message: "authToken header missing"
        });
    }
    try {
        const decoded = jwt.verify(authToken, JWT_SECRET);
        const { rows } = await pool.query(
            `
            SELECT id, role, account_status
            FROM users
            WHERE id = $1
            `,
            [decoded.user.id]
        );

        if (rows.length === 0) {
            return res.status(401).json({
                success: false,
                message: "Invalid token"
            });
        }
        req.user = rows[0];
        next();
    } catch (err) {
        console.error(err);
        return res.status(401).json({
            success: false,
            message: "Invalid auth token"
        });
    }
};

