/**
 * A name to show for a player who has none: two words and a number, such as "Quiet Heron 42".
 * It comes from the random handle and from nothing else, so it says nothing about the person, and it is the same everywhere.
 * No import of the Worker, so that a page can use it too. Change a word and every player with it gets another name.
 */

// 64 of each, so that six bits choose one. Plain, friendly words: none that could read as an insult about a person.
export const ADJECTIVES = (
  "Alert Amber Balmy Bold Brave Breezy Bright Brisk Calm Cheerful Clever Cosy Crisp Curious Dapper Daring " +
  "Dewy Eager Early Earnest Fearless Friendly Gentle Glad Golden Graceful Happy Hardy Helpful Honest Hopeful Jaunty " +
  "Jolly Joyful Keen Kind Lively Loyal Lucky Mellow Merry Mighty Nimble Noble Patient Peaceful Playful Polite " +
  "Proud Quick Quiet Ready Rosy Serene Silver Smart Snug Starry Steady Sunny Swift Upbeat Warm Wise"
).split(" ");

// None longer than eleven letters, so that a name fits a narrow list.
export const BIRDS = (
  "Albatross Avocet Bunting Condor Crane Curlew Dipper Dove Dunlin Eagle Egret Eider Falcon Finch Flamingo Gannet " +
  "Godwit Goldcrest Grebe Harrier Hawk Heron Hoopoe Ibis Jay Kestrel Kingfisher Kite Kiwi Lapwing Lark Linnet " +
  "Macaw Mallard Martin Merlin Nuthatch Oriole Osprey Owl Parrot Pelican Penguin Petrel Pipit Plover Puffin Quail " +
  "Raven Redstart Robin Sandpiper Siskin Sparrow Spoonbill Starling Stork Swallow Swan Tern Thrush Wagtail Waxwing Wren"
).split(" ");

function hashOf(handle: string) {
  // FNV-1a, then mixed, because close handles must not give close names.
  let n = 0x811c9dc5;
  for (let i = 0; i < handle.length; i++) n = Math.imul(n ^ handle.charCodeAt(i), 0x01000193);
  n = Math.imul(n ^ (n >>> 16), 0x85ebca6b);
  n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35);
  return (n ^ (n >>> 16)) >>> 0;
}

/** The two digits behind the two words, 10 to 99. They are not unique, and prove nothing. The number of a name that the developer sent is another one: `name_tag`. */
export const tagOf = (handle: string) => 10 + ((hashOf(handle) >>> 12) % 90);

export function birdName(handle: string) {
  const n = hashOf(handle);
  return `${ADJECTIVES[n & 63]} ${BIRDS[(n >>> 6) & 63]} ${tagOf(handle)}`;
}
