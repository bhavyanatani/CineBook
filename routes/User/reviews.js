const express = require("express");
const router = express.Router();
const { pool } = require("../../db");
const authenticate = require("../../middleware/authentication");
const authorizeRoles = require("../../middleware/authorizeRoles");
const isActive = require("../../middleware/isActive");

// Helper: Recalculate movie rating
async function recalculateMovieRating(client, movieId) {
    // update rating/count if reviews exist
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

    // if no reviews exist, reset
    await client.query(`
        UPDATE movies
        SET rating = NULL,
            rating_count = 0
        WHERE id = $1
          AND NOT EXISTS (
              SELECT 1 FROM movie_reviews WHERE movie_id = $1
          )
    `, [movieId]);
}

// add a review
router.post("/movies/:movieId/reviews", authenticate, authorizeRoles("USER"), isActive, async (req, res) => {
    const userId = Number(req.user.id);
    const movieId = Number(req.params.movieId);
    const { rating, review_text } = req.body;

    if (!Number.isInteger(userId)) {
        return res.status(401).json({ success: false, message: "Unauthorized" });
    }

    if (!Number.isInteger(movieId)) {
        return res.status(400).json({ success: false, message: "Invalid movie ID" });
    }

    const ratingVal = Number(rating);
    if (!Number.isInteger(ratingVal) || ratingVal < 1 || ratingVal > 10) {
        return res.status(400).json({ success: false, message: "Rating must be between 1 and 10" });
    }

    if (review_text !== undefined && typeof review_text !== "string") {
        return res.status(400).json({ success: false, message: "Invalid review_text" });
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        // movie exists and active
        const movieRes = await client.query(`
            SELECT id
            FROM movies
            WHERE id = $1 AND is_active = TRUE
        `, [movieId]);

        if (movieRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({ success: false, message: "Movie not found or inactive" });
        }

        // insert review
        const reviewRes = await client.query(`
            INSERT INTO movie_reviews (movie_id, user_id, rating, review_text)
            VALUES ($1, $2, $3, $4)
            RETURNING id, movie_id, user_id, rating, review_text, created_at
        `, [movieId, userId, ratingVal, review_text || null]);

        // recalculate rating
        await recalculateMovieRating(client, movieId);

        await client.query("COMMIT");

        return res.status(201).json({
            success: true,
            message: "Review created successfully",
            review: reviewRes.rows[0]
        });

    } catch (error) {
        await client.query("ROLLBACK");

        if (error.code === "23505") {
            return res.status(409).json({
                success: false,
                message: "You have already reviewed this movie"
            });
        }

        console.error("Error creating review:", error);
        return res.status(500).json({ success: false, message: "Internal server error" });
    } finally {
        client.release();
    }
});

// get reviews for a movie
router.get("/movies/:movieId/reviews", async (req, res) => {
    const movieId = Number(req.params.movieId);

    if (!Number.isInteger(movieId)) {
        return res.status(400).json({ success: false, message: "Invalid movie ID" });
    }

    try {
        const reviewsRes = await pool.query(`
            SELECT
                r.id,
                r.rating,
                r.review_text,
                r.created_at,
                r.updated_at,
                u.id AS user_id,
                u.name AS user_name
            FROM movie_reviews r
            JOIN users u ON r.user_id = u.id
            WHERE r.movie_id = $1
            ORDER BY r.created_at DESC
        `, [movieId]);

        return res.status(200).json({
            success: true,
            reviews: reviewsRes.rows
        });

    } catch (error) {
        console.error("Error fetching reviews:", error);
        return res.status(500).json({ success: false, message: "Internal server error" });
    }
});

//get my reviews
router.get("/movies/:movieId/reviews/me", authenticate, authorizeRoles("USER"), isActive, async (req, res) => {
    const userId = Number(req.user.id);
    const movieId = Number(req.params.movieId);

    if (!Number.isInteger(movieId)) {
        return res.status(400).json({ success: false, message: "Invalid movie ID" });
    }

    try {
        const reviewRes = await pool.query(`
            SELECT id, movie_id, user_id, rating, review_text, created_at, updated_at
            FROM movie_reviews
            WHERE movie_id = $1 AND user_id = $2
            LIMIT 1
        `, [movieId, userId]);

        if (reviewRes.rows.length === 0) {
            return res.status(404).json({
                success: false,
                message: "No review found"
            });
        }

        return res.status(200).json({
            success: true,
            review: reviewRes.rows[0]
        });

    } catch (error) {
        console.error("Error fetching my review:", error);
        return res.status(500).json({ success: false, message: "Internal server error" });
    }
});

//update a review
router.patch("/reviews/:reviewId", authenticate, authorizeRoles("USER"), isActive, async (req, res) => {
    const userId = Number(req.user.id);
    const reviewId = Number(req.params.reviewId);

    const { rating, review_text } = req.body;

    if (!Number.isInteger(reviewId)) {
        return res.status(400).json({ success: false, message: "Invalid review ID" });
    }

    const updates = [];
    const values = [];
    let idx = 1;

    if (rating !== undefined) {
        const ratingVal = Number(rating);
        if (!Number.isInteger(ratingVal) || ratingVal < 1 || ratingVal > 10) {
            return res.status(400).json({ success: false, message: "Rating must be between 1 and 10" });
        }
        updates.push(`rating = $${idx++}`);
        values.push(ratingVal);
    }

    if (review_text !== undefined) {
        if (typeof review_text !== "string") {
            return res.status(400).json({ success: false, message: "Invalid review_text" });
        }
        updates.push(`review_text = $${idx++}`);
        values.push(review_text.trim().length === 0 ? null : review_text.trim());
    }

    if (updates.length === 0) {
        return res.status(400).json({ success: false, message: "No fields to update" });
    }

    updates.push(`updated_at = CURRENT_TIMESTAMP`);

    values.push(reviewId, userId);

    const updateQuery = `
        UPDATE movie_reviews
        SET ${updates.join(", ")}
        WHERE id = $${idx++} AND user_id = $${idx}
        RETURNING id, movie_id, user_id, rating, review_text, created_at, updated_at
    `;

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        // update review
        const updateRes = await client.query(updateQuery, values);

        if (updateRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Review not found or not owned by you"
            });
        }

        const updatedReview = updateRes.rows[0];

        // recalculate rating
        await recalculateMovieRating(client, updatedReview.movie_id);

        await client.query("COMMIT");

        return res.status(200).json({
            success: true,
            message: "Review updated successfully",
            review: updatedReview
        });

    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Error updating review:", error);
        return res.status(500).json({ success: false, message: "Internal server error" });
    } finally {
        client.release();
    }
});

//delete a review
router.delete("/reviews/:reviewId", authenticate, authorizeRoles("USER"), isActive, async (req, res) => {
    const userId = Number(req.user.id);
    const reviewId = Number(req.params.reviewId);

    if (!Number.isInteger(reviewId)) {
        return res.status(400).json({ success: false, message: "Invalid review ID" });
    }

    const client = await pool.connect();
    try {
        await client.query("BEGIN");

        const reviewRes = await client.query(`
            DELETE FROM movie_reviews
            WHERE id = $1 AND user_id = $2
            RETURNING movie_id
        `, [reviewId, userId]);

        if (reviewRes.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                message: "Review not found or not owned by you"
            });
        }

        const movieId = reviewRes.rows[0].movie_id;

        await recalculateMovieRating(client, movieId);

        await client.query("COMMIT");

        return res.status(200).json({
            success: true,
            message: "Review deleted successfully"
        });

    } catch (error) {
        await client.query("ROLLBACK");
        console.error("Error deleting review:", error);
        return res.status(500).json({ success: false, message: "Internal server error" });
    } finally {
        client.release();
    }
});


module.exports = router;
