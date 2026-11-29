import { safeStorage } from 'electron';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { resolveXdgPaths } from '../env/runtime';

interface EncryptedSecretMap {
  [key: string]: string; // base64 of safeStorage.encryptString() buffer
}

export class SecretStore {
  private readonly filePath: string;

  constructor(configDir?: string) {
    const dir = configDir ?? resolveXdgPaths().configDir;
    this.filePath = join(dir, 'secrets.json');
  }

  isAvailable(): boolean {
    try {
      return safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  private readMap(): EncryptedSecretMap {
    if (!existsSync(this.filePath)) return {};
    try {
      const raw = readFileSync(this.filePath, 'utf-8');
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object') {
        return parsed as EncryptedSecretMap;
      }
      return {};
    } catch {
      return {};
    }
  }

  private writeMap(map: EncryptedSecretMap): void {
    const dir = resolveXdgPaths().configDir;
    mkdirSync(dir, { recursive: true });
    writeFileSync(this.filePath, JSON.stringify(map, null, 2), {
      encoding: 'utf-8',
      mode: 0o600
    });
  }

  hasSecret(key: string): boolean {
    const map = this.readMap();
    return Boolean(map[key]);
  }

  setSecret(key: string, plaintext: string): void {
    if (!this.isAvailable()) {
      throw new Error(
        'System keyring encryption (Electron safeStorage / libsecret) is unavailable. Install or unlock your Linux keyring service to store API keys securely.'
      );
    }
    const encrypted = safeStorage.encryptString(plaintext);
    const map = this.readMap();
    map[key] = encrypted.toString('base64');
    this.writeMap(map);
  }

  getSecret(key: string): string | null {
    const map = this.readMap();
    const encoded = map[key];
    if (!encoded) return null;
    if (!this.isAvailable()) return null;
    try {
      return safeStorage.decryptString(Buffer.from(encoded, 'base64'));
    } catch {
      return null;
    }
  }

  deleteSecret(key: string): void {
    const map = this.readMap();
    if (key in map) {
      delete map[key];
      this.writeMap(map);
    }
  }
}
