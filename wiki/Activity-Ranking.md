# Activity Ranking

The activity ranking combines chat participation from Discord, the website's community chat, and Path of Titans in-game chat.

## How XP works

- An eligible message awards a random 15–25 XP.
- A member can earn XP once every 60 seconds across all sources. The cooldown is shared, so switching between Discord, website, and game chat does not earn extra XP.
- Messages must contain at least five non-whitespace characters.
- Staff chat, bots, webhook posts, and game accounts that are not linked to Discord do not earn XP.
- In-game activity is attributed through the member's linked AGID.

Levels use a cumulative threshold of `5 × level² + 50 × level + 100` XP. Use `/rank` to view a member's rank and `/leaderboard` to view the top ten. The website dashboard shows each member's progress and the top five.
