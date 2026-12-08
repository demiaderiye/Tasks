/**
 * Makes the expo-secure-store mock (jest.setup.ts), synchronous and async, remember what
 * is written, in a fresh map per call: for code that writes a value and reads it back
 * later. Test-only.
 */
import { jest } from '@jest/globals';
import * as SecureStore from 'expo-secure-store';

export function memorySecureStore(): Map<string, string> {
  const items = new Map<string, string>();
  jest.mocked(SecureStore.getItem).mockImplementation((key) => items.get(key) ?? null);
  jest.mocked(SecureStore.setItem).mockImplementation((key, value) => {
    items.set(key, value);
  });
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => items.get(key) ?? null);
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => {
    items.set(key, value);
  });
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async (key) => {
    items.delete(key);
  });
  return items;
}
