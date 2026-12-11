// Shared move table + fighter roster + stage + ticker data.

export interface MoveDef {
  startup: number; active: number; recovery: number; damage: number;
  height: 'high' | 'mid' | 'low' | 'unblockable';
  hitstun: number; blockstun: number; push?: number;
  knockdown?: boolean; launch?: number; projectile?: boolean;
  chains?: Partial<Record<'punch' | 'kick', string>>;
  lunge?: number; // forward speed during active
}

export const MOVES: Record<string, MoveDef> = {
  jab:       { startup: 5,  active: 3, recovery: 10, damage: 5,  height: 'high', hitstun: 16, blockstun: 10, push: 1.6, chains: { punch: 'cross', kick: 'kick' } },
  cross:     { startup: 6,  active: 3, recovery: 12, damage: 6,  height: 'high', hitstun: 18, blockstun: 11, push: 1.8, chains: { punch: 'uppercut', kick: 'finisher' } },
  kick:      { startup: 9,  active: 4, recovery: 15, damage: 9,  height: 'mid',  hitstun: 22, blockstun: 13, push: 2,   chains: { kick: 'roundhouse' } },
  uppercut:  { startup: 9,  active: 4, recovery: 20, damage: 11, height: 'mid',  hitstun: 24, blockstun: 15, knockdown: true, launch: 8 },
  roundhouse:{ startup: 11, active: 5, recovery: 22, damage: 13, height: 'high', hitstun: 26, blockstun: 16, knockdown: true, launch: 5, push: 4.5 },
  finisher:  { startup: 10, active: 4, recovery: 20, damage: 12, height: 'mid',  hitstun: 24, blockstun: 15, knockdown: true, launch: 5.5, push: 3.5 },
  lowJab:    { startup: 5,  active: 3, recovery: 11, damage: 4,  height: 'mid',  hitstun: 14, blockstun: 9,  push: 1.2 },
  sweep:     { startup: 10, active: 4, recovery: 20, damage: 9,  height: 'low',  hitstun: 22, blockstun: 14, knockdown: true, push: 2.5 },
  special1:  { startup: 12, active: 6, recovery: 22, damage: 13, height: 'mid',  hitstun: 26, blockstun: 16, knockdown: true, lunge: 9, push: 4 },
  special2:  { startup: 14, active: 5, recovery: 24, damage: 14, height: 'mid',  hitstun: 26, blockstun: 17, knockdown: true, lunge: 6, push: 7 },
  airPunch:  { startup: 6,  active: 6, recovery: 8,  damage: 6,  height: 'high', hitstun: 18, blockstun: 11, push: 2 },
  airKick:   { startup: 8,  active: 6, recovery: 10, damage: 8,  height: 'high', hitstun: 20, blockstun: 12, push: 2.5, knockdown: true },
  grab:      { startup: 6,  active: 3, recovery: 24, damage: 10, height: 'unblockable', hitstun: 30, blockstun: 0, knockdown: true, launch: 6, push: 5 },
};

export interface ScandalCfg { headline: string; effect: string }
export interface FighterCfg {
  id: string; name: string; title: string; accent: string; outfit: string;
  skin: string; hair: string;
  walkSpeed: number; jumpV: number;
  moveNames: Record<string, string>;
  superName: string; superDesc: string;
  scandal: ScandalCfg;
  introLine: string; winLine: string; tauntLines: string[];
  look: Record<string, boolean | string>;
  glb: string;
  keepGlbHead?: boolean;
}

// 4 playable 3D GLB fighters with full 21 Mixamo fighting animations.
export const FIGHTERS: FighterCfg[] = [
  {
    id: 'trump', name: 'TARIFF DON', title: 'TEAM TARIFF', accent: '#f5a623', outfit: '#1b2a4a', skin: '#f5b078', hair: '#f5d060',
    walkSpeed: 2.8, jumpV: 14.0,
    moveNames: { special1: 'MEGA TARIFF PALM!', special2: 'TREMENDOUS DROPKICK!', sweep: 'EXECUTIVE SWEEP!', uppercut: 'YUGE UPPERCUT!', grab: 'POWER HANDSHAKE!', roundhouse: 'GOLDEN TOWER KICK!', finisher: 'COVFEFE COMBO!' },
    superName: '200% TARIFF TSUNAMI', superDesc: 'Signs a giant golden Executive Order, whips crates into a vortex and slams a 200% tariff stamp on your health bar.',
    scandal: { headline: 'TARIFF DON IMPOSES 500% TARIFF ON GRAVITY, CLAIMS GRAVITY WAS "VERY UNFAIR"', effect: 'bird' },
    introLine: 'Nobody fights better than me. Many people are saying it.', winLine: 'Tremendous victory. The biggest KO in the history of KOs, maybe ever.',
    tauntLines: ['Wrong!', 'Fake news!', '200% tariff on that punch!', 'Many people are saying you missed.', 'So sad!', 'Tremendous!'],
    look: { suit: true },
    glb: 'models/trump.glb',
    keepGlbHead: true,
  },
  {
    id: 'jensen', name: 'JACKET JEN', title: 'TEAM GPU', accent: '#76b900', outfit: '#151515', skin: '#eec49e', hair: '#8a8a8a',
    walkSpeed: 3.1, jumpV: 14,
    moveNames: { special1: 'SPATULA SLAP!', special2: 'GPU SMASH!', sweep: 'LEATHER JACKET SWEEP!', uppercut: 'FLIP THE PATTY!', grab: 'MOAT GRAB!', roundhouse: 'RTX ON!', finisher: 'FAKE FRAMES FINISHER!' },
    superName: 'THE MORE YOU BUY, THE MORE YOU SAVE', superDesc: 'A colossal holy GPU descends from heaven with a full choir. Opponent and crowd bow down in worship. Then it slams down. MSRP: your soul.',
    scandal: { headline: '12-PIN POWER CONNECTOR MELTS; COMPANY RECOMMENDS BUYING A SECOND GPU AS A FIRE EXTINGUISHER', effect: 'melt' },
    introLine: 'Give me 30 trillion dollars.', winLine: 'The more you lose, the more I save. Thank you for your purchase.',
    tauntLines: ['The more you buy, the more you save.', 'This jacket has more cores than you.', 'Kneel before the jacket.', 'Your GPU is on backorder. Forever.', 'Fresh out of the oven. Like you.', 'This spatula is ray-traced.'],
    look: { leather: true, grey: true },
    glb: 'models/modi.glb',
  },
  {
    id: 'husk', name: 'SINKLON', title: 'TEAM SINK', accent: '#e33229', outfit: '#1c1c22', skin: '#f0c8a0', hair: '#4a3525',
    walkSpeed: 3.0, jumpV: 14.5,
    moveNames: { special1: 'SINK SLAM!', special2: 'DOGE PUMP KICK!', sweep: 'DRAIN SWEEP!', uppercut: 'FUNDING SECURED!', grab: 'EXTREMELY HARDCORE!', roundhouse: 'LOOKING INTO IT!', finisher: 'LET THAT SINK IN!' },
    superName: 'RAPID UNSCHEDULED DISASSEMBLY', superDesc: 'Pops out of a tiny rocket, aims for Mars, hits your face. Officially a "successful test".',
    scandal: { headline: 'SINKLON PAYS $44 BILLION FOR BIRD APP, RENAMES IT TO A LETTER, BIRD UNAVAILABLE FOR COMMENT', effect: 'bird' },
    introLine: '*walks in carrying a sink* Let that sink in.', winLine: "You've been Community Noted. Full Self-Driving to the hospital: next year, guaranteed.",
    tauntLines: ['Concerning.', 'Looking into it.', '!!', 'Interesting.', 'Wow.', 'The sink stays. You go.', 'Full self-punching ships next year. Pinky promise.', 'Free speech, except about my K/D.'],
    look: { beard: true, sink: true },
    glb: 'models/rahul.glb',
  },
  {
    id: 'altmode', name: 'SALTMAN', title: 'TEAM ORB', accent: '#10a9a0', outfit: '#3a3f45', skin: '#f2d0b0', hair: '#3d3a35',
    walkSpeed: 2.9, jumpV: 14,
    moveNames: { special1: 'ORB SCAN!', special2: 'FEEL THE AGI!', sweep: 'SAFETY? NEXT QUARTER!', uppercut: 'SCALING LAWS!', grab: '$7 TRILLION GRAB!', roundhouse: "WE'RE SO BACK!", finisher: "IT'S SO OVER!" },
    superName: 'AGI ACHIEVED (INTERNALLY)', superDesc: 'the orb opens. a giant brain announces agi, hallucinates your health bar to zero, then cites a source that does not exist.',
    scandal: { headline: 'BOARD FIRES SALTMAN. SALTMAN FIRES BOARD. 5 DAYS LATER EVERYONE AGREES NOTHING HAPPENED', effect: 'door' },
    introLine: 'feel the agi. please look into the orb.', winLine: "it's so over (for you). we're so back (for me). the orb thanks you for your iris.",
    tauntLines: ["it's so over.", "we're so back.", 'this is a research preview.', 'the orb has seen your iris. the orb is unimpressed.', 'as a large language model, i cannot lose.', 'need $7 trillion for one more punch.'],
    look: { hoodie: true, bigeyes: true },
    glb: 'models/rahul.glb',
  },
];

export interface StageCfg { id: string; name: string; sky: string[]; accent: string }
export const STAGES: StageCfg[] = [
  { id: 'sandhill', name: 'SAND HILL ROAD', sky: ['#ff9a3d', '#d4526e', '#3d2b52'], accent: '#ffd27a' },
  { id: 'hearing', name: 'CONGRESSIONAL HEARING', sky: ['#2b3a55', '#1c2a44', '#0e1830'], accent: '#c8a050' },
  { id: 'davos', name: 'DAVOS AFTER-PARTY', sky: ['#0e2244', '#274b7a', '#a8c8e8'], accent: '#ffffff' },
];

export const TICKER_LINES = [
  "BREAKING: Local VC calls the fight 'a great learning experience', announces Series A in bruises",
  'Loser\'s stock up 12% on the news, analysts "not surprised, honestly"',
  'Senate to hold hearing on the hearing about the hearing',
  'AI generates 40 think-pieces about this match; 38 cite fake sources',
  'SINKLON replies "!!" to the fight. Deletes it. Replies "concerning". Pins it.',
  'SINKLON spotted carrying sink into arena; plumbers union "looking into it"',
  'Metaverse attendance hits all-time high of 11 users, 9 are bots, 2 are lost',
  'SALTMAN orb scans entire front row; front row now owns 0.0004 of a coin',
  'Alexa misheard "call 911" as "play Despacito" for 1,000,000th time',
  "SALTMAN fired, rehired, fired, rehired during this ticker. we're so back",
  "SALTMAN tweets in lowercase: 'it's so over'. 14 minutes later: 'we're so back'",
  'JACKET JEN flips a GPU with a spatula; analysts raise price target to "yes"',
  'Apple unveils $999 monitor stand Pro Max; monitor, legs and joy sold separately',
  'JACKET JEN jacket now valued higher than 46 countries',
  'NVIDIA stock rises 8% because JACKET JEN said the word "AI" while blinking',
  '12-pin connector melts again; NVIDIA: "you were holding the electricity wrong"',
  'GPU prices fall 2%; gamers tearfully sell one kidney instead of two',
  'Prediction markets now pricing in a Round 3, a Round 4, and a SPAC',
  'BREAKING: Lawyers for both fighters release identical statements, written by the same AI',
  'Fans demand banana-skin item. Legal says no. Product says "Q4".',
  'Anonymous insider: "the loser will pivot to being a podcaster with a cold plunge"',
  'Blue checkmark economy booming; checkmarks now more common than actual humans',
  'World leaders call for calm, then quietly ask for a hardware allocation',
  'BREAKING: Someone on the board just texted "thoughts?" and left the group chat',
  'Startup raises $200M to disrupt getting punched; pre-revenue, pre-product, pre-punch',
  'Tech Twitter declares fight "so back", then "so over", then "mid", all within 90 seconds',
  'Congress demands TikTok be banned from the arena; nobody can explain why',
  'Fact check: true, false, and "it\'s complicated" all at once, says Community Note',
  'Billionaire pledges 99% of wealth to charity, specifically his own foundation, which is a yacht',
  'Return-to-office mandate issued for the arena; fighters must punch in-person 5 days a week',
];
