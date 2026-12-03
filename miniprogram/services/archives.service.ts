import {callCloud} from './cloud-client'
import type {ArchiveQuery,ArchiveRow} from '../../shared/archives'
export const archivesService={
 page:(query:ArchiveQuery)=>callCloud<{items:ArchiveRow[];total:number}>('fitness','getArchivePage',[query]),
 detail:(id:string)=>callCloud<ArchiveRow>('fitness','getArchiveDetail',[{id}]),
 versions:(reportId:string,page:number)=>callCloud<{items:ArchiveRow[];total:number}>('fitness','getArchiveVersionPage',[{reportId,page,pageSize:20}]),
}
