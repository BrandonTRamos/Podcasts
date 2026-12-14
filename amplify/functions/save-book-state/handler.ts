import { getAmplifyDataClientConfig } from '@aws-amplify/backend/function/runtime'
import { Amplify } from 'aws-amplify'
import { generateClient } from 'aws-amplify/data'
import type { Schema } from '../../data/resource'
import { saveBookState, type BookRequest } from './saveBookState'

const { resourceConfig, libraryOptions } = await getAmplifyDataClientConfig(
  process.env as Parameters<typeof getAmplifyDataClientConfig>[0],
)
Amplify.configure(resourceConfig, libraryOptions)
const client = generateClient<Schema>({ authMode: 'iam' })

export const handler: Schema['saveBookState']['functionHandler'] = (event) =>
  saveBookState(event, (query, variables) => client.graphql({ query, variables }) as ReturnType<BookRequest>)
