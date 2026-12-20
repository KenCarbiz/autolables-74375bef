REVOKE EXECUTE ON FUNCTION public.open_lot_label_replacement(uuid, text, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.confirm_lot_label_replacement_print(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.confirm_lot_label_replaced(uuid) FROM PUBLIC, anon, authenticated;
