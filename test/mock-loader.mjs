const mocks = {
  '@deepseek-ai/schemastery': `
    const chain = () => ({ default() { return this }, optional() { return this } })
    const z = { object: (shape) => ({ shape }), string: chain, number: chain, boolean: chain, array: chain }
    export default z
  `,
  '@deepseek-ai/dsh-tools': `export function defineTool(def) { return def }`,
  '@deepseek-ai/dsh-llm': `export function createUserMessage(message) { return { role: 'user', ...message } }`,
}

export async function resolve(specifier, context, nextResolve) {
  if (mocks[specifier]) return { url: `mock:${specifier}`, shortCircuit: true }
  return nextResolve(specifier, context)
}

export async function load(url, context, nextLoad) {
  if (url.startsWith('mock:')) {
    return { format: 'module', source: mocks[url.slice(5)], shortCircuit: true }
  }
  return nextLoad(url, context)
}