# Stats Team Spreadsheets

The shared spreadsheet workspace is available at `/stats-team`. Access is granted to members who have the Discord role configured in `STATS_TEAM_ROLE_ID`, as well as users at the Owner or Developer access levels. The bot must be able to fetch members of `STAFF_GUILD_ID` so it can check role membership.

Authorized users can edit cells, create and rename tabs, import/export CSV, and see live cell changes from other open sessions. If two people save edits to the same cell, the last saved value wins. Each workbook starts with one tab and cannot be left without a tab. Workbook creation is limited to Owners and Developers; only Developers can permanently delete a workbook and its contents.

The grid supports 250 rows and 80 columns per tab. Cell values are limited to 10,000 characters; CSV uploads are limited to 1 MB. Formatting includes bold, italic, text color, and cell fill color. Formulas support arithmetic (`=A1*2+B1`) and `SUM`, `AVG`/`AVERAGE`, `MIN`, `MAX`, and `COUNT`, including cell ranges such as `=SUM(A1:A10)`. Unsupported formula functions are rejected.

Workbook and cell data is stored in the application's SQLite database. CSV import replaces the selected tab's current contents. CSV export downloads the selected tab's cell values, preserving supported formulas and neutralizing formula-like text that could execute when opened in a spreadsheet program.
