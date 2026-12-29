import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export async function GET() {
  return NextResponse.json({
    ok: true,
    supabaseConfigured: isSupabaseConfigured(),
    encryptionConfigured: Boolean(process.env.APP_ENCRYPTION_KEY?.trim()),
    wsUrl: process.env.NEXT_PUBLIC_WS_URL?.trim() || "ws://localhost:3001",
    timestamp: new Date().toISOString(),
  });
}
