export const isDeclarationFile = (file: string) => /\.d\.[cm]?ts$/.test(file)

export const isJavaScript = (file: string) => /\.[cm]?jsx?$/.test(file)

export const isScript = (file: string) => /\.[cm]?[jt]sx?$/.test(file)
