import {callCloud} from './cloud-client'
import type {ArchiveRow,ArchiveQuery} from '../../../shared/archives'
export const archivesService={
 page:(query:ArchiveQuery,exporting=false)=>callCloud<{items:ArchiveRow[];total:number}>('admin',exporting?'exportArchivePage':'getArchivePage',[query]),
 detail:(id:string)=>callCloud<ArchiveRow>('admin','getArchiveDetail',[{id}]),
 versions:(reportId:string,page:number)=>callCloud<{items:ArchiveRow[];total:number}>('admin','getArchiveVersionPage',[{reportId,page,pageSize:20}]),
 changes:(reportId:string,page:number)=>callCloud<{items:{id:string;reason:string;occurred_at:string;before_score:string|null;after_score:string|null}[];total:number}>('admin','getArchiveChangePage',[{reportId,page,pageSize:20}]),
 archive:(year:string)=>callCloud<{releases:number;batches:number}>('admin','archiveAcademicYear',[{year}]),
}
