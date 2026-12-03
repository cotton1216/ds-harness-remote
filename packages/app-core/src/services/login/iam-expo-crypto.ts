import { CryptoDigestAlgorithm, digestStringAsync, getRandomBytes } from 'expo-crypto'
import type { IamCrypto } from './iam-flow'

function hexToBytes(hex: string): Uint8Array {
  const pairs = Math.floor(hex.length / 2)
  const bytes = new Uint8Array(pairs)
  for (let index = 0; index < pairs; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

/** Native crypto backed by expo-crypto (CSPRNG + SHA-256). */
export const expoIamCrypto: IamCrypto = {
  randomBytes: byteCount => getRandomBytes(byteCount),
  sha256: async text => hexToBytes(await digestStringAsync(CryptoDigestAlgorithm.SHA256, text)),
}
