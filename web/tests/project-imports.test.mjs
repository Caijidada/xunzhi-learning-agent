import { test } from 'node:test'
import assert from 'node:assert/strict'
import { importLinks } from '../src/projects/imports.ts'

test('resolve project imports to local definitions, with a path back to the importing line', () => {
  const files=[
    {path:'ui/src/Read.vue',text:'<script>\nimport { read } from "../api"\n</script>'},
    {path:'ui/api.ts',text:'// fetch\n\nexport async function read() {}'},
    {path:'app/run.py',text:'from .tools import read'},
    {path:'app/tools.py',text:'\ndef read(): pass'},
    {path:'src/books/Route.java',text:'package books;\nimport db.Repo;'},
    {path:'src/db/Repo.java',text:'package db;\npublic class Repo {}'},
  ]
  const links=importLinks(files)
  for(const [from,to,target,line] of [[0,1,3,2],[2,3,2,1],[4,5,2,2]]){
    const result=links.get(files[from].path)[0]
    const back=links.get(files[to].path)[0]
    assert.deepEqual([result.direction,result.path,result.start],['imports',files[to].path,target])
    assert.deepEqual([back.direction,back.path,back.start],['usedBy',files[from].path,line])
  }
})
test('skip external references, ambiguous classes and routes outside the project', () => {
  const links=importLinks([
    {path:'index.ts',text:'import api from "../api"\nimport other from "api"'},
    {path:'api.ts',text:'export const api = true'},
    {path:'Route.java',text:'import db.Repo;'},
    {path:'v1/Repo.java',text:'package db;'},
    {path:'v2/Repo.java',text:'package db;'},
  ])
  assert.ok([...links.values()].every(group=>group.length===0))
})
