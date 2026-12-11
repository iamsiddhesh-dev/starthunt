// Scores a ranked list of job ids against hand-checked grades.
//
// A grade is 0 (no), 1 (long shot), 2 (worth applying) or 3 (would apply today).
// A job the list leaves out counts as not shown, so a search that returns three
// good jobs and nothing else cannot score a perfect precision@10.

/** The lowest grade that counts as relevant. */
export const RELEVANT_GRADE = 2;

export type Grades = ReadonlyMap<string, number>;

const relevant = (grades: Grades, ids: string[]) =>
  ids.filter((id) => (grades.get(id) ?? 0) >= RELEVANT_GRADE).length;

/** Relevant jobs in the first k, over k. Fewer than k shown still divides by k. */
export function precisionAtK(ranking: string[], grades: Grades, k: number): number {
  return relevant(grades, ranking.slice(0, k)) / k;
}

/** Relevant jobs in the first k, over all the relevant jobs there are. */
export function recallAtK(ranking: string[], grades: Grades, k: number): number {
  const total = relevant(grades, [...grades.keys()]);
  return total === 0 ? 0 : relevant(grades, ranking.slice(0, k)) / total;
}

// A grade 3 is worth much more than a grade 1 (7 against 1), and a job counts
// for less the further down it sits.
const dcg = (gradesInOrder: number[]) =>
  gradesInOrder.reduce((sum, g, i) => sum + (2 ** g - 1) / Math.log2(i + 2), 0);

/** DCG of the first k, over the DCG of the best possible order of every graded job. */
export function ndcgAtK(ranking: string[], grades: Grades, k: number): number {
  const best = dcg([...grades.values()].sort((a, b) => b - a).slice(0, k));
  return best === 0 ? 0 : dcg(ranking.slice(0, k).map((id) => grades.get(id) ?? 0)) / best;
}

export interface RankingScore {
  precision: number;
  ndcg: number;
  recall: number;
  shown: number;
}

export function scoreRanking(ranking: string[], grades: Grades, k = 10): RankingScore {
  return {
    precision: precisionAtK(ranking, grades, k),
    ndcg: ndcgAtK(ranking, grades, k),
    recall: recallAtK(ranking, grades, k),
    shown: ranking.length,
  };
}

export function meanAndRange(values: number[]): { mean: number; min: number; max: number } {
  return {
    mean: values.reduce((a, b) => a + b, 0) / values.length,
    min: Math.min(...values),
    max: Math.max(...values),
  };
}
