-- Stops people posting clips. Use it with `clips: false` in js/config.js.
-- Nothing is deleted. Running setup.sql again allows posting again.
revoke execute on function public.post_clip(text, text, text, int, int, real) from authenticated;
