from single_poll import execute

if __name__ == "__main__":
    execute("""
import {DynamoDBClient} from '@aws-sdk/client-dynamodb';
const send=DynamoDBClient.prototype.send;
DynamoDBClient.prototype.send=async function(cmd,...args){
 const result=await send.call(this,cmd,...args);
 if(cmd.constructor.name==='QueryCommand')result.Items=result.Items.filter(x=>x.id.S===process.env.TARGET);
 return result;
};
await import('./scripts/adSkipping/schedule.ts')
""")
