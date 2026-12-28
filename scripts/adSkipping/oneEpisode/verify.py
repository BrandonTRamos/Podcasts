from single_poll import execute

if __name__ == "__main__":
    execute("""
import {DynamoDBClient,GetItemCommand} from '@aws-sdk/client-dynamodb';
import {S3Client} from '@aws-sdk/client-s3';
import {awsAudioStorage} from './amplify/preparedAudio/aws.ts';
import {createPreparedAudio} from './amplify/preparedAudio/audio.ts';
import {adSkippingEligible} from './amplify/data/adSkipping.ts';
const e=process.env, sub=e.PREPARED_AUDIO_LISTENER_ID, db=new DynamoDBClient({});
const storage=awsAudioStorage({db,s3:new S3Client({}),Bucket:e.PREPARED_AUDIO_BUCKET,TableName:e.PREPARED_AUDIO_TABLE});
const audio=createPreparedAudio(storage,async id=>{
const {Item}=await db.send(new GetItemCommand({TableName:e.PLAYBACK_EPISODES_TABLE,Key:{id:{S:id}},ConsistentRead:true,ProjectionExpression:'listenerId,podcastId,enclosureUrl'}));
return {listenerId:Item.listenerId.S,podcastId:Item.podcastId.S,url:Item.enclosureUrl.S}
},adSkippingEligible);
const g=await audio.grant({identity:{sub,claims:{sub}}},e.TARGET);
if(!g)throw Error("no grant");
console.log(JSON.stringify({duration:g.durationSeconds,size:g.size,timeline:g.timeline,analysis:g.analysisVersion,format:g.format}))
""")
