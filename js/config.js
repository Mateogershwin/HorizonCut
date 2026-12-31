/* HorizonCut: where accounts and clips are kept. Leave both empty and HorizonCut is just the editor.
 * To switch profiles, clips and followers on, follow cloud/README.md. Both values are meant to be public.
 * Never put a "secret" or "service_role" key here. */
globalThis.HC = globalThis.HC || {};
globalThis.HC.config = {
  url: '', // like https://abcdefgh.supabase.co
  key: '', // the "publishable" key
};
