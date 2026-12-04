declare module "wavefunctioncollapse/model.js" {
  export default class WfcModel {
    FMX: number;
    FMY: number;
    FMXxFMY: number;
    T: number;
    weights: number[];
    propagator: number[][][];
    sumsOfOnes: number[];
    observed: number[] | null;
    onBoundary: (x: number, y: number) => boolean;
    initialize(): void;
    clear(): void;
    ban(cell: number, tile: number): void;
    propagate(): void;
    iterate(iterations: number, rng: () => number): boolean;
    isGenerationComplete(): boolean;
  }
}
