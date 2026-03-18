module.exports = (req, res, next) => {
    if (req.user && req.user.account_status !== 'ACTIVE') {
        return res.status(403).json({
            success: false,
            message: "Action forbidden: Your account is suspended or blocked."
        });
    }
    next();
};
