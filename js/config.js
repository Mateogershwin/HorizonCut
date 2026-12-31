/* HorizonCut: where accounts and clips are kept. Leave both empty and HorizonCut is just the editor.
 * These point at HorizonCut's own accounts. Running your own copy? Use your own project, or empty them.
 * To switch profiles, clips and followers on, follow cloud/README.md. Both values are meant to be public.
 * Never put a "secret" or "service_role" key here. */
globalThis.HC = globalThis.HC || {};
globalThis.HC.config = {
  url: 'https://jixkktppvibfuzfgylln.supabase.co',
  key: 'sb_publishable_KCOZQKhYIackNs9OUKheCg_JiA9ASVZ', // the "publishable" key
  clips: false, // true lets people post videos for everyone to see (also run cloud/setup.sql again)
  projects: false, // true adds "Save to cloud" to projects. Otherwise they are kept in the browser only
};
