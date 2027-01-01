// The word cards: four words each, of which a grid shows at most one.
export const CARDS: string[][] = [
  ['cook', 'soldier', 'lentils', 'house'],
  ['box', 'couch', 'octopus', 'shovel'],
  ['cape', 'stone', 'cake', 'happiness'],
  ['diamond', 'boat', 'security', 'armor'],
  ['plate', 'ring', 'laptop', 'shark'],
  ['light bulb', 'wardrobe', 'bear', 'mustache'],
  ['friends', 'king', 'cow', 'bag'],
  ['pirate', 'nurse', 'glasses', 'chicken'],
  ['sugar', 'rat', 'wolf', 'yellow'],
  ['piano', 'unicorn', 'dragon', 'dinosaur'],
  ['old', 'disease', 'vacation', 'snail'],
  ['hole', 'parachute', 'nice', 'wind'],
  ['paper', 'hero', 'red', 'earth'],
  ['ice', 'dog', 'sadness', 'french fries'],
  ['day', 'heavy', 'joy', 'baby bottle'],
  ['peak', 'doctor', 'ocean', 'jail'],
  ['cold', 'mean', 'snake', 'anger'],
  ['letter', 'autumn', 'road', 'group'],
  ['soap', 'painting', 'horse', 'ear'],
  ['bed', 'blue', 'fire', 'bus'],
  ['guitar', 'toy', 'slow', 'firefighter'],
  ['winter', 'school', 'tomato', 'train'],
  ['child', 'spaceship', 'desert', 'strawberry'],
  ['head', 'cheese', 'airport', 'castle'],
  ['pretty', 'hot', 'time', 'ugly'],
  ['fast', 'queen', 'disgust', 'suitcase'],
  ['cat', 'spring', 'duck', 'camel'],
  ['mouth', 'ankle', 'snow', 'pear'],
  ['wood', 'book', 'pen', 'helicopter'],
  ['cauliflower', 'camera', 'mountain', 'beach'],
  ['mushroom', 'ball', 'moon', 'mars'],
  ['avocado', 'butter', 'fountain', 'jungle'],
  ['foot', 'helmet', 'spider', 'brown'],
  ['eye', 'water', 'black', 'salad'],
  ['tall', 'shirt', 'fear', 'monkey'],
  ['war', 'treasure', 'goat', 'orange'],
  ['bicycle', 'air', 'green', 'sandwich'],
  ['zoo', 'motorcycle', 'pink', 'radish'],
  ['airplane', 'trailer', 'grey', 'arrow'],
  ['costume', 'light', 'teacher', 'vase'],
  ['arm', 'detective', 'knight', 'enemy'],
  ['nation', 'night', 'man', 'woman'],
  ['weird', 'meal', 'car', 'lightning'],
  ['history', 'smart', 'travel', 'veterinarian'],
  ['planet', 'cane', 'wheat', 'white'],
  ['palm tree', 'rubber band', 'small', 'young'],
  ['circus', 'chocolate', 'robot', 'dessert'],
  ['fish', 'pigeon', 'pig', 'honey'],
  ['map', 'president', 'summer', 'surprise'],
  ['leg', 'banana', 'chest', 'hat'],
];

/** `n` words from different cards, none of them in `used`. When too few cards
 *  have words left, every word counts as new again. */
export function pickWords(n: number, used: string[], below: (n: number) => number): { words: string[]; used: string[] } {
  const fresh = (seen: string[]) => CARDS.map((card) => card.filter((w) => !seen.includes(w))).filter((card) => card.length);
  let seen = used, cards = fresh(seen);
  if (cards.length < n) cards = fresh(seen = []);
  const words = Array.from({ length: n }, () => {
    const card = cards.splice(below(cards.length), 1)[0]!;
    return card[below(card.length)]!;
  });
  return { words, used: [...seen, ...words] };
}
