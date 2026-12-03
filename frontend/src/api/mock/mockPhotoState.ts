export const uploadedKeys = new Set<string>()
export const failedOnce = new Set<string>()

export function clearMockPhotoKeys(groupId: number) {
  for (const values of [uploadedKeys, failedOnce]) {
    for (const key of values) if (key.startsWith(`${groupId}:`)) values.delete(key)
  }
}
