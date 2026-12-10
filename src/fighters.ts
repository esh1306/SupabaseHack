export type MoveKey = 'punch' | 'kick' | 'grab' | 'super'
export interface MoveDef { name: string; quips: string[] }
export interface FighterDef {
  id: string // sprite file: public/fighters/<id>.png
  name: string
  hint: string
  color: string
  color2: string
  weakness: string
  intro: string
  win: string
  ko: string
  moves: Record<MoveKey, MoveDef>
}

export const FIGHTERS: FighterDef[] = [
  {
    id: 'jen', name: 'Jacket Jen', hint: 'Chip boss, leather jacket enthusiast', color: '#1b1b1b', color2: '#76b900',
    weakness: 'Export Ban',
    intro: 'Nice jacket, right? It is the same one.',
    win: 'The more you lose, the more I save.',
    ko: 'Sold out of health.',
    moves: {
      punch: { name: 'Kitchen Keynote Spatula', quips: ['Presenting from my kitchen!', 'Flip. Flip. Flip.'] },
      kick: { name: 'Sold Out', quips: ['Sorry, sold out!', 'Out of stock. Of mercy.'] },
      grab: { name: 'GPU Monopoly', quips: ['I own every GPU now.', 'Pass Go. Collect your pain.'] },
      super: { name: 'The More You Buy The More You Save', quips: ['THE MORE YOU BUY, THE MORE YOU SAVE!'] },
    },
  },
  {
    id: 'salt', name: 'Salt Altman', hint: 'AI lab boss, lowercase poet', color: '#d9dde8', color2: '#6a5acd',
    weakness: 'Glazing',
    intro: 'feel the agi.',
    win: 'back in 5 days.',
    ko: 'what did ilya see',
    moves: {
      punch: { name: 'Worldcoin Eyeball Orb', quips: ['look into the orb.', 'scan your eyes, get a punch.'] },
      kick: { name: 'Our GPUs Are Melting', quips: ['our gpus are melting.', 'please hold, servers on fire.'] },
      grab: { name: '$7 Trillion Please', quips: ['can i get $7 trillion.', 'just a small seed round.'] },
      super: { name: 'Rehire', quips: ['i love openai. i am back.', 'rehire. rehire. rehire.'] },
    },
  },
  {
    id: 'sink', name: 'Sink Lon', hint: 'Rocket and truck boss, let that sink in', color: '#222a35', color2: '#e0e6ee',
    weakness: 'FSD Next Year',
    intro: 'Concerning.',
    win: '!!',
    ko: 'Concerning.',
    moves: {
      punch: { name: 'Cybertruck Window', quips: ['Armor glass. Unbreakable. Mostly.', 'Throwing a steel ball. Oops.'] },
      kick: { name: 'Rapid Unscheduled Disassembly', quips: ['Rapid unscheduled disassembly!', 'That was planned. Probably.'] },
      grab: { name: 'DOGE Chainsaw', quips: ['Cutting costs. And you.', 'Much saw. Very cut.'] },
      super: { name: 'Let That Sink In', quips: ['LET THAT SINK IN!'] },
    },
  },
  {
    id: 'don', name: 'Tariff Don', hint: 'Deal-maker, big beautiful everything', color: '#1f2a5a', color2: '#e0202a',
    weakness: 'Windmills',
    intro: 'Tremendous!',
    win: 'Many people are saying I won. Biggest win ever.',
    ko: 'Wrong!',
    moves: {
      punch: { name: 'Covfefe Jab', quips: ['Covfefe!', 'Tremendous jab, believe me.'] },
      kick: { name: 'Golden Sneaker Kick', quips: ['Nobody fights better than me, believe me', 'Golden sneakers. Very classy.'] },
      grab: { name: 'Big Beautiful Wall', quips: ['Big beautiful wall!', 'You are not getting through.'] },
      super: { name: 'Tremendous Tariff', quips: ['TREMENDOUS TARIFF!'] },
    },
  },
]

export const byId = (id: string) => FIGHTERS.find(f => f.id === id)!
export const DISCLAIMER = 'Pure parody. We roast everyone equally. Nicknames are made up, nobody is accused of anything, and no real people were harmed.'
