/**
 * @tadvingari/renderer — `Renderer` interface + HyperFrames CLI implementation and
 * ffmpeg/ffprobe utilities. Node-only.
 */
export * from './types';
export {
  createRenderer,
  defaultHyperframesCli,
  HyperFramesRenderer,
  parseHfProgressLine,
  RenderError,
  type RenderErrorCode,
} from './hyperframes';
export {
  applyCuts,
  computeKeepRanges,
  concat,
  cutsToKeepRanges,
  cutVideo,
  detectSilences,
  extractAudio,
  ffmpegBin,
  ffprobeBin,
  frameDiff,
  frameStats,
  grabGrayFrame,
  makeThumbnail,
  measureDuration,
  mixAudio,
  parseSilenceDetect,
  probe,
  probeMeasured,
  silencesToCuts,
  synthTestVideo,
  type FrameStats,
  type GrayFrame,
  type MixInput,
  type SynthVideoOptions,
} from './ffmpeg';
export { ProcessError, run, runChecked, type RunOptions, type RunResult } from './exec';
export { renderCompiledProject, uniqueDirName, type RenderCompiledOptions, type RenderCompiledResult } from './project';
export {
  benchmarkDoc,
  machineSpecs,
  renderCostBenchmark,
  type BenchmarkCase,
  type BenchmarkOptions,
  type BenchmarkResult,
  type MachineSpecs,
} from './benchmark';
