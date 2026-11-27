import type { KnowledgeChunk } from '../types.ts';

export const HOTEL_KNOWLEDGE_BASE: KnowledgeChunk[] = [
  {
    id: 'kb-checkin-checkout',
    category: 'Policies',
    title: 'Check-In, Check-Out & Late Departure',
    content:
      'Standard check-in begins at 15:00 (3:00 PM) and standard check-out is at 12:00 (12:00 PM noon). VIP Suite and Penthouse guests enjoy complimentary late check-out until 14:00 (2:00 PM) subject to availability; extended check-out until 18:00 is available for 50% of the nightly rate. Express digital folio settlement is available directly through Front Desk.',
    keywords: ['check-in', 'check-out', 'checkout', 'late', 'departure', 'folio', 'invoice', 'extend'],
  },
  {
    id: 'kb-breakfast-dining',
    category: 'Dining',
    title: 'Breakfast & Signature Restaurants',
    content:
      'Le Jardin Conservatory serves our Champagne Buffet & À La Carte Breakfast daily from 06:30 to 10:30 (until 11:00 on weekends); complimentary for VIP Suite and Penthouse guests, or $48 per guest. Restaurant Lumière (2 Michelin Stars, Chef Laurent Vasseur) serves contemporary French gastronomy for dinner Tuesday through Sunday from 18:30 to 22:30 (smart elegant attire required). The Terrace Lounge offers afternoon tea from 14:00 to 17:30 and evening craft cocktails until 01:00.',
    keywords: ['breakfast', 'restaurant', 'dining', 'dinner', 'lunch', 'hours', 'time', 'bar', 'cocktail', 'tea', 'jardin', 'michelin'],
  },
  {
    id: 'kb-room-service-menu',
    category: 'Room Service',
    title: '24/7 In-Room Dining Menu & Pricing',
    content:
      'In-Room Dining operates 24 hours a day with an average delivery target under 20 minutes. Signatures include: Continental Breakfast Tray ($34), Eggs Benedict with Smoked Salmon ($28), Brioche French Toast ($24), Truffle Croque Monsieur ($32), Lobster Bisque with Cognac Cream ($29), Wagyu Beef Burger on Brioche ($38), Pan-Seared Sea Bass ($46), Artisanal Cheese & Charcuterie Board ($36), Valrhona Chocolate Soufflé ($22), Acqua Panna / San Pellegrino 750ml ($11), and Billecart-Salmon Brut Rosé Half-Bottle ($85). A $8 tray service fee applies; waived for VIP Suites.',
    keywords: ['room service', 'menu', 'order', 'food', 'eat', 'hungry', 'price', 'burger', 'bisque', 'champagne', 'wine', 'coffee', 'water', 'breakfast'],
  },
  {
    id: 'kb-spa-pool',
    category: 'Wellness',
    title: 'Lumière Spa, Thermal Pool & Fitness Atelier',
    content:
      'The heated indoor infinity pool and vitality hydrotherapy circuit on Floor 6 are open daily from 06:00 to 22:00 (adult-only quiet hours from 20:00 to 22:00). Lumière Spa treatments (deep-tissue massage $210/60m, signature cellular facial $245/75m, private hammam ritual $290/90m) are available from 09:00 to 21:00 by reservation. The 24-hour Technogym Fitness Atelier is accessible with your room keycard.',
    keywords: ['spa', 'pool', 'swim', 'massage', 'facial', 'gym', 'fitness', 'sauna', 'steam', 'wellness', 'hours'],
  },
  {
    id: 'kb-wifi-tech',
    category: 'Connectivity',
    title: 'Complimentary High-Speed Wi-Fi & In-Room Technology',
    content:
      'Connect to the private network "Lumiere_Suites_5G" (password: "LumiereVIP2026" — also automatically authenticated via your room number and surname). Fiber speeds exceed 1 Gbps symmetrical across all suites and lounges. Every suite includes Apple AirPlay / Chromecast on the 65-inch Bang & Olufsen television, universal USB-C bedside power, and automated blackout drapery controls on the bedside tablet.',
    keywords: ['wifi', 'wi-fi', 'internet', 'password', 'network', 'tv', 'chromecast', 'airplay', 'connect'],
  },
  {
    id: 'kb-housekeeping-pillow',
    category: 'Housekeeping',
    title: 'Housekeeping, Evening Turndown & Pillow Menu',
    content:
      'Twice-daily housekeeping includes morning refresh (09:00–13:00) and evening turndown service (18:00–20:30) with Valrhona artisanal chocolates and chamomile linen mist. Complimentary Pillow Menu options include Hungarian Goose Down, Hypoallergenic Silk, Memory Foam Cervical Support, and Buckwheat Hull. Same-day laundry and 2-hour express pressing are available upon request.',
    keywords: ['towel', 'pillow', 'turndown', 'clean', 'housekeeping', 'laundry', 'iron', 'press', 'sheets', 'blanket', 'robe', 'slippers'],
  },
  {
    id: 'kb-transport-airport',
    category: 'Concierge',
    title: 'Chauffeur Airport Transfers & Valet Parking',
    content:
      'Private chauffeur transfers are available 24/7 in our fleet of Mercedes-Benz S-Class sedans ($165 one-way to International Airport, ~30 minutes) and Mercedes V-Class luxury vans ($210 one-way). Helicopter transfers to the city heliport can be arranged with 4 hours notice. Overnight valet parking with complimentary EV charging is $65 per night.',
    keywords: ['airport', 'transfer', 'car', 'taxi', 'chauffeur', 'mercedes', 'valet', 'parking', 'driver', 'pickup', 'flight'],
  },
  {
    id: 'kb-local-guide',
    category: 'Concierge',
    title: 'Curated Neighborhood & Cultural Recommendations',
    content:
      'Lumière Hotel & Suites is situated steps from the Grand Opera House (4-minute walk), the Museum of Modern Art (7-minute walk), and the flagship Avenue Montaigne luxury boutiques (3-minute walk). Our Les Clefs d’Or concierges hold priority evening allocations for private gallery viewings, opera box seats, and river twilight cruises.',
    keywords: ['local', 'guide', 'nearby', 'walk', 'museum', 'opera', 'shopping', 'boutique', 'tour', 'recommend', 'attraction'],
  },
  {
    id: 'kb-safety-maintenance',
    category: 'Operations',
    title: '24/7 Engineering, Security & Medical Assistance',
    content:
      'On-site licensed engineers and security officers are stationed 24/7 with a sub-10-minute response SLA for urgent suite issues including HVAC/air conditioning faults, plumbing leaks, electrical issues, electronic safe resets, or keycard lockouts. An on-call multilingual physician can reach any suite within 20 minutes.',
    keywords: ['ac', 'air conditioner', 'hot', 'cold', 'leak', 'water', 'broken', 'noise', 'safe', 'lock', 'locked', 'doctor', 'medical', 'emergency', 'security'],
  },
];
