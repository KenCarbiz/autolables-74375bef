DROP FUNCTION IF EXISTS public.confirm_lot_label_replaced(uuid);
DROP FUNCTION IF EXISTS public.confirm_lot_label_replacement_print(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.open_lot_label_replacement(uuid, text, integer, text);
DROP FUNCTION IF EXISTS public.lot_label_member(uuid);
DROP TABLE IF EXISTS public.lot_label_replacement_tasks;
