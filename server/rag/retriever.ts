import type { KnowledgeChunk } from '../types.ts';
import { HOTEL_KNOWLEDGE_BASE } from './knowledgeBase.ts';

const ARABIC_HINTS: Record<string, string[]> = {
  'kb-breakfast-dining': ['إفطار', 'افطار', 'فطور', 'مطعم', 'مطاعم', 'عشاء', 'غداء', 'أكل', 'اكل', 'طعام'],
  'kb-room-service-menu': ['خدمة الغرف', 'غرف', 'قهوة', 'شاي', 'قائمة', 'منيو', 'برجر', 'باستا', 'سلطة'],
  'kb-spa-pool-wellness': ['سبا', 'مساج', 'مسبح', 'حمام سباحة', 'ساونا', 'جيم', 'رياضة', 'لياقة'],
  'kb-checkin-checkout-wifi': ['واي فاي', 'انترنت', 'إنترنت', 'تسجيل الخروج', 'مغادرة', 'وصول', 'باسورد', 'كلمة السر'],
  'kb-housekeeping-pillow': ['تنظيف', 'مناشف', 'فوط', 'وسادة', 'مخدة', 'وسائد', 'غسيل', 'كي', 'ترتيب'],
  'kb-airport-transport': ['مطار', 'توصيل', 'سيارة', 'ليموزين', 'سائق', 'تاكسي', 'مواصلات'],
  'kb-local-guide': ['أماكن', 'سياحة', 'جولة', 'متحف', 'قريب', 'المدينة', 'خروج'],
  'kb-engineering-security-medical': ['تكييف', 'مكيف', 'تسريب', 'ماء', 'عطل', 'صيانة', 'مفتاح', 'طبيب', 'دكتور', 'أمن', 'طوارئ', 'خزنة'],
};

function lexicalScore(query: string, chunk: KnowledgeChunk): number {
  const normalizedQuery = query.toLowerCase();
  const tokens = normalizedQuery
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2);

  let score = 0;

  // Arabic semantic keyword hints
  const arHints = ARABIC_HINTS[chunk.id];
  if (arHints) {
    for (const hint of arHints) {
      if (normalizedQuery.includes(hint)) {
        score += 4.0;
      }
    }
  }

  for (const kw of chunk.keywords) {
    if (normalizedQuery.includes(kw.toLowerCase())) {
      score += 3.0;
    }
  }
  const combinedText = `${chunk.title} ${chunk.category} ${chunk.content}`.toLowerCase();
  for (const token of tokens) {
    if (combinedText.includes(token)) {
      score += 1.0;
    }
  }
  return score;
}

export async function retrieveHotelKnowledge(
  query: string,
  topK = 3
): Promise<KnowledgeChunk[]> {
  const scored = HOTEL_KNOWLEDGE_BASE.map((chunk) => ({
    chunk,
    score: lexicalScore(query, chunk),
  }));

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK).map((s) => s.chunk);
}
