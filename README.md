# Training Tracker

## Try it on this computer

In PowerShell, from this folder:

```powershell
python -m http.server 8765 --bind 127.0.0.1
```

Open http://localhost:8765. Data stays in that browser until sync is set up.

## Sync phone and computer

1. **Database:** create a free account and project at https://supabase.com. Check the current free-tier limits.
2. **Tables:** open the SQL Editor, paste all of `schema.sql`, and run it once.
3. **Your login:** under Authentication > Users, add a user with your email and a strong password, marked as confirmed. Then turn off new sign-ups in the Authentication settings.
4. **Web address:** put these files on an HTTPS static host such as GitHub Pages: `index.html`, `app.js`, `sw.js`, `manifest.webmanifest`, `icon.svg`.
5. **Connect:** the project URL and publishable key are built into `app.js` (`DEFAULT_SYNC`), so on each device just open the address and sign in under Settings. In Supabase, turn off "Allow new users to sign up" (Authentication → Sign In / Providers) so nobody else can make an account. Never put a secret or service_role key in the app.
6. **Phone:** choose "Add to Home Screen" in the browser menu.

Menu names on these sites can change.

## Good to know

- Sets are saved on the device at once and synced when online.
- If the same item changes on two devices, the newest change wins.
- Download a backup from Settings now and then. "Restore backup" reads it back; newer changes on the device are kept.
- Change workouts (exercises, order, target sets) in Settings > Workouts. Add new exercises from "+ Add an exercise".
- Database set up before December 2026? Run `update-2026-12.sql` once in the SQL Editor before uploading the new app files. (Safe to run again; it now also adds the `completed` column for the Today overview.)
