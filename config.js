/**
 * AI Photo Booth Web App - 全域設定檔
 * 部署 Google Apps Script (GAS) 後，請將下方的 GAS_WEB_APP_URL 替換為您的實際 Web App URL。
 */
window.APP_CONFIG = {
  // 1. Google Apps Script Web App URL (部署後替換此處)
  GAS_WEB_APP_URL: "https://script.google.com/macros/s/AKfycbz9QDDWzLCrATViFCCnW4q4PmaKQ54h1BtOIco7PW3BcLb9iqDBTAvQCiA9UwkJDhDr/exec",

  // 2. 預設活動標題 (可在 iPad 工作台更改，顯示於頁首及 4R 相紙底部)
  EVENT_TITLE: "🎄 MERRY CHRISTMAS 2026",

  // 3. 圖片壓縮設定 (手機上傳用)
  MAX_IMAGE_EDGE: 1200, // 長邊最大像素
  JPEG_QUALITY: 0.85,   // JPEG 壓縮品質 (0 ~ 1)

  // 4. 列印後台自動輪詢間隔 (毫秒)
  POLL_INTERVAL_MS: 5000,

  // 5. 4R 相紙輸出尺寸 (300 DPI: 4x6 inch = 1200x1800 px)
  PRINT_WIDTH: 1200,
  PRINT_HEIGHT: 1800,

  // 6. 預設 AI 風格選項 (iPad 端顯示)
  AI_STYLES: [
    {
      id: "anime",
      name: "日系動漫",
      subtitle: "Japanese Anime",
      emoji: "✨",
      badgeColor: "from-pink-500 to-rose-500",
      prompt: "Transform this photo into a vibrant high-quality Japanese anime illustration, Studio Ghibli and Makoto Shinkai inspired lighting, clean line art, expressive eyes, keep the person's identity, pose, and composition."
    },
    {
      id: "watercolor",
      name: "水彩手繪",
      subtitle: "Watercolor Art",
      emoji: "🎨",
      badgeColor: "from-sky-500 to-teal-500",
      prompt: "Transform this photo into an artistic hand-painted watercolor portrait on textured paper, soft pastel color washes, delicate brush strokes, warm natural light, keep the person's likeness and pose."
    },
    {
      id: "blindbox",
      name: "3D 盲盒公仔",
      subtitle: "3D Chibi Toy",
      emoji: "🧸",
      badgeColor: "from-amber-500 to-orange-500",
      prompt: "Transform the subject into a cute 3D vinyl blind-box chibi toy figure, Pop Mart style, smooth matte PVC texture, studio softbox lighting, adorable proportions, keep key outfit and hairstyle details."
    },
    {
      id: "cyberpunk",
      name: "賽博龐克",
      subtitle: "Cyberpunk Neon",
      emoji: "🌆",
      badgeColor: "from-violet-600 to-cyan-500",
      prompt: "Transform this photo into a cinematic cyberpunk portrait, futuristic neon cyan and magenta rim lighting, subtle sci-fi techwear details, rainy night city bokeh background, keep the person's face and pose."
    }
  ]
};
