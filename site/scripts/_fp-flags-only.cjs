console.log(
  JSON.stringify({
    hasGemini: Boolean(process.env.GEMINI_API_KEY),
    geminiLen: (process.env.GEMINI_API_KEY || '').length,
    hasMaps: Boolean(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY),
    discoveryEnabled: process.env.DISCOVERY_ASSISTANT_ENABLED || null,
    chatbotModel: process.env.CHATBOT_GEMINI_MODEL || null,
    qaIsolation: process.env.QA_ISOLATION_MODE || null,
    supabaseRef: (() => {
      try {
        return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || '').hostname.split('.')[0];
      } catch {
        return null;
      }
    })(),
  }),
);
