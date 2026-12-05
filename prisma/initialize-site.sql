INSERT INTO public."SiteSetting" (
  "id", "heroIntroduction", "heroIntroductionEn", "contactUrl", "socialLinks", "updatedAt"
) VALUES (
  1,
  '全栈工程师，喜欢把麻烦事做成好用的软件。',
  'Full-stack engineer. I like turning hassles into useful software.',
  'mailto:lawson.yu.lee@gmail.com',
  '[
    {"name": "X", "url": "https://x.com/lawson_zz", "icon": "x"},
    {"name": "GitHub", "url": "https://github.com/lawson-yu", "icon": "github"}
  ]'::jsonb,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("id") DO NOTHING;
