const express = require('express');
const { requireAuth, attachWebPermissions } = require('../middleware/auth');
const { getActivityProgress } = require('../../utils/ActivityRanking');

const router = express.Router();

router.get('/', requireAuth, attachWebPermissions, (req, res) => {
    const user = req.session.user;
    req.db.markNotificationsViewed(user.id, {
        scope: 'private',
        includeRecipient: true
    });
    const linkedAccount = req.db.getUserByDiscordId(user.id);
    const activity = req.db.getActivityRank(user.id);
    const activityProgress = getActivityProgress(activity?.total_xp || 0);
    const activityLeaderboard = req.db.getActivityLeaderboard(5).map(entry => ({
        ...entry,
        level: getActivityProgress(entry.total_xp).level
    }));

    let inventory = [];
    if (linkedAccount && linkedAccount.inventory) {
        try {
            inventory = typeof linkedAccount.inventory === 'string'
                ? JSON.parse(linkedAccount.inventory)
                : linkedAccount.inventory;
        } catch {
            inventory = [];
        }
    }

    res.render('dashboard', {
        user,
        linkedAccount,
        inventory,
        activity,
        activityProgress,
        activityLeaderboard
    });
});

module.exports = router;
