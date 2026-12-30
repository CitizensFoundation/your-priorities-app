declare module "knuth-shuffle-seeded" {
  function shuffle<T>(array: T[], seed?: string | number): T[];
  export = shuffle;
}
