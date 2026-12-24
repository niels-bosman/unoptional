export const COMPILERS = ['tsrs', 'typescript'] as const
export type CompilerName = (typeof COMPILERS)[number]
