import { describe, expect, it } from 'vitest';
import type { HardwareInfo } from '@shared/types/ollama';
import {
  estimateMemoryFit,
  estimateQ4BytesFromBillions,
  parseNvidiaSmiCsv,
  parseParameterSizeToBillions
} from './detector';

const GIB = 1024 * 1024 * 1024;

describe('hardware detector & VRAM fit estimator', () => {
  it('parses nvidia-smi CSV output cleanly', () => {
    const csv = `NVIDIA GeForce RTX 4090, 24564, 21000\nNVIDIA RTX 3060, 12288, 11800\n`;
    const gpus = parseNvidiaSmiCsv(csv);

    expect(gpus).toHaveLength(2);
    expect(gpus[0]).toMatchObject({
      name: 'NVIDIA GeForce RTX 4090',
      vendor: 'nvidia',
      vramTotalBytes: 24564 * 1024 * 1024,
      vramFreeBytes: 21000 * 1024 * 1024
    });
  });

  it('classifies a model that fits inside VRAM', () => {
    const hw: HardwareInfo = {
      ramTotalBytes: 32 * GIB,
      ramFreeBytes: 20 * GIB,
      totalVramBytes: 16 * GIB,
      gpus: [],
      detectedAt: new Date().toISOString()
    };

    const fit = estimateMemoryFit(8 * GIB, hw);
    expect(fit.level).toBe('vram');
    expect(fit.label).toBe('Fits in VRAM');
  });

  it('classifies partial GPU offload when larger than VRAM but fits combined VRAM + RAM', () => {
    const hw: HardwareInfo = {
      ramTotalBytes: 32 * GIB,
      ramFreeBytes: 24 * GIB,
      totalVramBytes: 8 * GIB,
      gpus: [],
      detectedAt: new Date().toISOString()
    };

    const fit = estimateMemoryFit(14 * GIB, hw);
    expect(fit.level).toBe('partial');
    expect(fit.label).toBe('Partial Offload');
  });

  it('classifies CPU Only when no GPU VRAM is present and model fits in RAM', () => {
    const hw: HardwareInfo = {
      ramTotalBytes: 32 * GIB,
      ramFreeBytes: 24 * GIB,
      totalVramBytes: 0,
      gpus: [],
      detectedAt: new Date().toISOString()
    };

    const fit = estimateMemoryFit(10 * GIB, hw);
    expect(fit.level).toBe('cpu');
  });

  it('classifies Exceeds Memory when model is too large for system memory', () => {
    const hw: HardwareInfo = {
      ramTotalBytes: 16 * GIB,
      ramFreeBytes: 8 * GIB,
      totalVramBytes: 8 * GIB,
      gpus: [],
      detectedAt: new Date().toISOString()
    };

    const fit = estimateMemoryFit(40 * GIB, hw);
    expect(fit.level).toBe('too-large');
  });

  it('parses parameter size labels and estimates Q4 memory footprint', () => {
    expect(parseParameterSizeToBillions('14b')).toBe(14);
    expect(parseParameterSizeToBillions('0.5B')).toBe(0.5);
    expect(parseParameterSizeToBillions('135m')).toBeCloseTo(0.135);
    expect(parseParameterSizeToBillions('latest')).toBeUndefined();

    expect(estimateQ4BytesFromBillions(8)).toBe(Math.round(8 * 0.65 * GIB));
  });
});
