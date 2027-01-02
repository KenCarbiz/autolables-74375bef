// TEST ONLY. Stands in for sign-in; every permission is still decided by the database.
import { persona } from "./supabase.js";
export const useAuth = () => ({ user: { id: persona() }, isAdmin: true, loading: false });
