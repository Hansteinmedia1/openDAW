export type AudioLevels = { bass: number, mid: number, high: number, rms: number }
export type LinesEngine = {
    gl: WebGL2RenderingContext
    canvas: HTMLCanvasElement
    resize(width: number, height: number): void
    beat(): void
    render(nowSeconds: number, deltaSeconds: number, levels: AudioLevels, pixelRatio: number): void
}
export function createEngine(canvas: HTMLCanvasElement): LinesEngine
