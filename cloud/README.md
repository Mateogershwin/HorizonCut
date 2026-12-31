# Switching on profiles, clips and followers

HorizonCut's editor needs nothing online. Accounts and posted clips do, and they are kept in [Supabase](https://supabase.com). Until you do this, the site is just the editor and those buttons stay hidden. It takes about ten minutes.

1. **Make a project.** Sign up at supabase.com, press **New project**, and pick a region near you. It must be a new, empty project: sharing one with another app would break that app, so the setup refuses to.
2. **Set up the database.** Open **SQL Editor**, paste in all of [`setup.sql`](setup.sql), and press **Run**. Running it again later is safe.
3. **Allow sign up without email.** In **Authentication**, find the **Email** sign-in provider. Leave it on, but turn **Confirm email** off. HorizonCut never asks for an email address; it signs people in with a username and password.
4. **Copy two values.** From the project's API settings, copy the **Project URL** and the **publishable** key. Never use the **secret** or **service_role** key: anyone could then do anything.
5. **Paste them** into [`js/config.js`](../js/config.js) and push. Your site shows **Join free**, **Clips** and **Profile** once it has updated.
   Set `clips` and `projects` to `true` there if you want people to post clips or keep projects in the cloud. Without clips, also run [`no-clips.sql`](no-clips.sql).
6. **Make yourself staff.** Join on your own site, then run this in the SQL Editor with your username. A **Reports** button appears on your profile.

   ```sql
   update public.profiles set staff = true where username = 'yourname';
   ```

Menus in Supabase move around now and then, so names may differ slightly.

## Before you open it to people

- **Space.** Supabase's free plan keeps 1 GB of files, up to 50 MB each, and pauses a project after a week with no visitors. That is enough to try it with friends. Check [their prices](https://supabase.com/pricing) before inviting more.
- **Projects in the cloud** use the same space. Each person gets 250 MB, and staff 700 MB, set in `private.cloud_limit` in `setup.sql`. Paused or deleted Supabase projects take the cloud copies with them, but every device keeps its own. Whoever runs the Supabase project could open people's files there, and the app says so before anyone uploads.
- **The law.** Letting people post videos for others to see brings legal duties. In the UK that is the Online Safety Act, which covers small sites too. Start with [Ofcom's guide for small services](https://www.ofcom.org.uk/online-safety/illegal-and-harmful-content/helping-small-services-navigate-the-online-safety-act). This page isn't legal advice.
- **Looking after it.** Someone has to read the reports. Three people reporting a clip hides it until staff press **Keep** or **Take down**. Taking down hides the clip; delete the file itself under **Storage** if it must be gone at once.
- **Fake accounts.** With no email, making accounts is easy. If that becomes a problem, Supabase can add a CAPTCHA, which would need a small change to the join form.

## What protects people

- The tables can't be read or changed directly. Everything goes through functions in `setup.sql` that check who is asking, and `tests/cloud_rules.py` tries to break them.
- Files go into a folder only their owner can add to or delete from.
- Forgotten passwords are reset with a recovery code shown once at sign up. Only a scrambled copy is kept, so a lost code can't be looked up.
