import {callCloud} from './cloud-client'
import type {ScoreQuery,ScorePage,ScoreDetail} from '../../../shared/score-browser'
export const scoreService={
 classes:(q:{page:number;pageSize:number;search?:string;college?:string})=>callCloud<{items:{id:string;college:string;className:string;students:number}[];total:number}>('admin','getStudentScoreClassPage',[q]),
 batches:(q:{page:number;pageSize:number;search?:string;college?:string})=>callCloud<{items:{id:string;name:string;date:string;published:boolean}[];total:number}>('admin','getStudentScoreBatchPage',[q]),
 page:(q:ScoreQuery,exporting=false)=>callCloud<ScorePage>('admin',exporting?'exportStudentScorePage':'getStudentScorePage',[q]),
 detail:(id:string)=>callCloud<ScoreDetail>('admin','getStudentScoreDetail',[{id,page:1,pageSize:1}]),
}
