const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");


// get all reviews
router.get("/", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    try {
        const reviewsRes = await pool.query(`
            SELECT
                r.id,
                r.movie_id,
                m.title AS movie_title,
                r.user_id,
                u.name AS user_name,
                u.email AS user_email,
                r.rating,
                r.review_text,
                r.created_at,
                r.updated_at
            FROM movie_reviews r
            JOIN movies m ON r.movie_id = m.id
            JOIN users u ON r.user_id = u.id
            ORDER BY r.created_at DESC
        `);

        return res.status(200).json({
            success: true,
            reviews: reviewsRes.rows
        });

    } catch (error) {
        console.error("Error fetching all reviews:", error);
        return res.status(500).json({ success: false, message: "Internal server error" });
    }
});

// get reviews of a movie
router.get("/movies/:movieId/reviews", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    const movieId = Number(req.params.movieId);

    if (!Number.isInteger(movieId)) {
        return res.status(400).json({
            success: false,
            message: "Invalid movie ID"
        });
    }

    try {
        // check movie exists
        const movieRes = await pool.query(`
            SELECT id, title
            FROM movies
            WHERE id = $1
        `, [movieId]);

        if (movieRes.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Movie not found"
            });
        }

        const reviewsRes = await pool.query(`
            SELECT
                r.id,
                r.movie_id,
                m.title AS movie_title,
                r.user_id,
                u.name AS user_name,
                u.email AS user_email,
                r.rating,
                r.review_text,
                r.created_at,
                r.updated_at
            FROM movie_reviews r
            JOIN users u ON r.user_id = u.id
            JOIN movies m ON r.movie_id = m.id
            WHERE r.movie_id = $1
            ORDER BY r.created_at DESC
        `, [movieId]);

        return res.status(200).json({
            success: true,
            movie: movieRes.rows[0],
            reviews: reviewsRes.rows
        });

    } catch (error) {
        console.error("Error fetching movie reviews (admin):", error);
        return res.status(500).json({
            success: false,
            message: "Internal server error"
        });
    }
});

// delete a review(abusive/fake review)
router.delete("/:reviewId", authenticate, authorizeRoles("ADMIN"), isActive, async (req, res) => {
    const reviewId = Number(req.params.reviewId);

    if (!Number.isInteger(reviewId)) {
        return res.status(400).json({ success: false, message: "Invalid review ID" });
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        const deletedRes = await client.query(`
            DELETE FROM movie_reviews
            WHERE id = $1
            RETURNING movie_id
        `, [reviewId]);

        if (deletedRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Review not found"
            });
        }

        const movieId = deletedRes.rows[0].movie_id;

        // recalculate movie rating after deletion
        await client.query(`
            UPDATE movies
            SET rating = sub.avg_rating,
                rating_count = sub.cnt
            FROM (
                SELECT 
                    movie_id,
                    ROUND(AVG(rating)::numeric, 1) AS avg_rating,
                    COUNT(*) AS cnt
                FROM movie_reviews
                WHERE movie_id = $1
                GROUP BY movie_id
            ) sub
            WHERE movies.id = sub.movie_id
        `, [movieId]);

        await client.query(`
            UPDATE movies
            SET rating = NULL,
                rating_count = 0
            WHERE id = $1
              AND NOT EXISTS (
                  SELECT 1 FROM movie_reviews WHERE movie_id = $1
              )
        `, [movieId]);

        await client.query("COMMIT");

        return res.status(200).json({
            success: true,
            message: "Review deleted successfully"
        });

    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Error deleting review (admin):", error);
        return res.status(500).json({ success: false, message: "Internal server error" });
    } finally {
        client.release();
    }
});


module.exports = router;
