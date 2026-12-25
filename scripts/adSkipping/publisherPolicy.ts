// Offline only. Print the recording permissions for review, without creating or attaching a policy.
import { storagePermissions } from '../../amplify/preparedAudio/resources.ts'

const [bucket, table, subject] = process.argv.slice(2)
if (!/^arn:aws:s3:::[a-z0-9.-]+$/.test(bucket) || !/^arn:aws:dynamodb:[a-z0-9-]+:[0-9]{12}:table\/[a-zA-Z0-9_.-]+$/.test(table)) {
  throw new Error('Expected the private bucket ARN and recording table ARN')
}
const statements = storagePermissions(bucket, table, subject, 'publisher')
console.log(JSON.stringify({ Version: '2012-10-17', Statement: statements.map(item => item.toStatementJson()) }, null, 2))
