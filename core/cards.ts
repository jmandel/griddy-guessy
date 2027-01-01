// The word cards, as they are in the box: two sides, and two words on each
// side, printed head to head. A card lies beside the grid showing one word.

export interface WordCard { front: [string, string]; back: [string, string] }

/** A card in its place, and which way up it was first laid (0 to 3). */
export interface Laid { card: number; first: number }

/** How many grids a set of cards gives: as laid, turned upside down, flipped
 *  over, and turned again. */
export const TURNS = 4;

/** The word a card shows after `turn` of those moves. */
export function wordShown({ card, first }: Laid, turn: number): string {
  const { front, back } = CARDS[card]!;
  const over = (first >> 1) ^ (turn >> 1), upsideDown = (first & 1) ^ (turn & 1);
  return (over ? back : front)[upsideDown]!;
}

export const CARDS: WordCard[] = [
  { front: ['cook', 'soldier'], back: ['lentils', 'house'] },
  { front: ['box', 'couch'], back: ['octopus', 'shovel'] },
  { front: ['cape', 'stone'], back: ['cake', 'happiness'] },
  { front: ['diamond', 'boat'], back: ['security', 'armor'] },
  { front: ['plate', 'ring'], back: ['laptop', 'shark'] },
  { front: ['light bulb', 'wardrobe'], back: ['bear', 'mustache'] },
  { front: ['friends', 'king'], back: ['cow', 'bag'] },
  { front: ['pirate', 'nurse'], back: ['glasses', 'chicken'] },
  { front: ['sugar', 'rat'], back: ['wolf', 'yellow'] },
  { front: ['piano', 'unicorn'], back: ['dragon', 'dinosaur'] },
  { front: ['old', 'disease'], back: ['vacation', 'snail'] },
  { front: ['hole', 'parachute'], back: ['nice', 'wind'] },
  { front: ['paper', 'hero'], back: ['red', 'earth'] },
  { front: ['ice', 'dog'], back: ['sadness', 'french fries'] },
  { front: ['day', 'heavy'], back: ['joy', 'baby bottle'] },
  { front: ['peak', 'doctor'], back: ['ocean', 'jail'] },
  { front: ['cold', 'mean'], back: ['snake', 'anger'] },
  { front: ['letter', 'autumn'], back: ['road', 'group'] },
  { front: ['soap', 'painting'], back: ['horse', 'ear'] },
  { front: ['bed', 'blue'], back: ['fire', 'bus'] },
  { front: ['guitar', 'toy'], back: ['slow', 'firefighter'] },
  { front: ['winter', 'school'], back: ['tomato', 'train'] },
  { front: ['child', 'spaceship'], back: ['desert', 'strawberry'] },
  { front: ['head', 'cheese'], back: ['airport', 'castle'] },
  { front: ['pretty', 'hot'], back: ['time', 'ugly'] },
  { front: ['fast', 'queen'], back: ['disgust', 'suitcase'] },
  { front: ['cat', 'spring'], back: ['duck', 'camel'] },
  { front: ['mouth', 'ankle'], back: ['snow', 'pear'] },
  { front: ['wood', 'book'], back: ['pen', 'helicopter'] },
  { front: ['cauliflower', 'camera'], back: ['mountain', 'beach'] },
  { front: ['mushroom', 'ball'], back: ['moon', 'mars'] },
  { front: ['avocado', 'butter'], back: ['fountain', 'jungle'] },
  { front: ['foot', 'helmet'], back: ['spider', 'brown'] },
  { front: ['eye', 'water'], back: ['black', 'salad'] },
  { front: ['tall', 'shirt'], back: ['fear', 'monkey'] },
  { front: ['war', 'treasure'], back: ['goat', 'orange'] },
  { front: ['bicycle', 'air'], back: ['green', 'sandwich'] },
  { front: ['zoo', 'motorcycle'], back: ['pink', 'radish'] },
  { front: ['airplane', 'trailer'], back: ['grey', 'arrow'] },
  { front: ['costume', 'light'], back: ['teacher', 'vase'] },
  { front: ['arm', 'detective'], back: ['knight', 'enemy'] },
  { front: ['nation', 'night'], back: ['man', 'woman'] },
  { front: ['weird', 'meal'], back: ['car', 'lightning'] },
  { front: ['history', 'smart'], back: ['travel', 'veterinarian'] },
  { front: ['planet', 'cane'], back: ['wheat', 'white'] },
  { front: ['palm tree', 'rubber band'], back: ['small', 'young'] },
  { front: ['circus', 'chocolate'], back: ['robot', 'dessert'] },
  { front: ['fish', 'pigeon'], back: ['pig', 'honey'] },
  { front: ['map', 'president'], back: ['summer', 'surprise'] },
  { front: ['leg', 'banana'], back: ['chest', 'hat'] },
];
