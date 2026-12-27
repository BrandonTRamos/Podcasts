// The refresh deadline once depended on how far the wall clock advanced
// between two explicit ticks. Check options even when stored in a variable.
export default {
  meta: { name: 'tincan' },
  rules: {
    'manual-test-clock': {
      create(context) {
        return {
          Property(node) {
            if ((node.key.name ?? node.key.value) === 'shouldAdvanceTime' && node.value.value === true) {
              context.report({ node, message: 'Advance fake time explicitly after the action settles. Wall time makes deadline tests load-dependent.' })
            }
          },
        }
      },
    },
  },
}
