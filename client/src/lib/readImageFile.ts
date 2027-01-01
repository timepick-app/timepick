export interface LoadedImage {
  file: File
  /** `data:` et non `blob:` : la politique de sécurité de production bloque les images `blob:`. */
  src: string
  /** Dimensions telles qu'affichées, orientation de la photo comprise. */
  width: number
  height: number
}

/** Lit et décode une image choisie par l'utilisateur. Rejette si elle est illisible. */
export async function readImageFile(file: File): Promise<LoadedImage> {
  const src = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
  const image = new Image()
  image.src = src
  await image.decode()
  return { file, src, width: image.naturalWidth, height: image.naturalHeight }
}
