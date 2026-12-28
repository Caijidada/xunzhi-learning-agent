<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { ArrowRight, BookOpen, Check, CornerDownRight, FileCode2, GraduationCap, LoaderCircle, RotateCcw, Sparkles } from '@lucide/vue'
import { api } from '../api'
import SourcePreview from './SourcePreview.vue'
import type { Anchor, ProjectFile, Snippet } from './retrieval'
import { anchorOf, fileExcerpts, levels, localChecklist, localQuestion, practiceSources, replayInfo,
  references, scoreParts, selfReview, summary, type Attempt, type Card, type Challenge, type Difficulty,
  type Practice, type Review, type Scope } from './interview'

const props = defineProps<{
  active:boolean
  overview:Snippet[]
  sources:Snippet[]
  selected:Anchor|null
  path:string
  file?:ProjectFile
  model?:{ configured:boolean; model:string; base_url:string }
  localOnly:boolean
  remember:boolean
}>()
const emit = defineEmits<{ jump:[anchor:Anchor]; settings:[]; practice:[item:Practice] }>()
const scroll = ref<HTMLElement>()
const difficulty = ref<Difficulty>('basic')
const scope = ref<Scope>('project')
const card = shallowRef<Card>()
const answer = ref('')
const feedback = shallowRef<Review>()
const checking = ref(false)
const checks = ref<number[]>([])
const attempts = shallowRef<Attempt[]>([])
const busy = ref(false)
const error = ref('')
const discard = ref(false)
const replayRequest = shallowRef<Card>()
const canUseModel = computed(() => !!props.model?.configured && !props.localOnly)
const stats = computed(() => summary(attempts.value))
const breakdown = computed(() => card.value?.ai && feedback.value ? scoreParts(feedback.value) : [])
const file = computed(() => props.file?.path === props.path ? fileExcerpts(props.file) : [])
const scopes = computed(() => [
  {id:'project',label:'整个项目',disabled:false},
  {id:'file',label:'当前文件',disabled:!props.path},
  {id:'selection',label:'选中代码',disabled:!props.selected},
] as const)
const pool = computed(() => practiceSources(scope.value,attempts.value.length,props.overview,
  file.value,props.selected,props.sources))
const sources = computed(() => card.value?.sources ?? pool.value)
const citations = computed(() => references(sources.value,
  feedback.value?.source_ids ?? card.value?.source_ids ?? []))
const rubric = computed(() => card.value && !card.value.ai ?
  localChecklist(card.value.sources[0],card.value.difficulty) : [])
const label = computed(() => levels.find(level=>level.id===(card.value?.difficulty ?? difficulty.value))!)
const sharing = computed(() => canUseModel.value && (!card.value || card.value.ai) && !feedback.value)
let pending:AbortController|undefined

function resetScope() {
  scope.value = props.selected ? 'selection' : props.path ? 'file' : 'project'
}
watch(() => props.active,active => {
  if (active && !card.value && !busy.value) resetScope()
}, {immediate:true})
function stop() {
  pending?.abort()
  pending = undefined
  busy.value = false
}
watch(() => props.localOnly,local => { if (local) stop() })
onBeforeUnmount(stop)
function reset(next?:Card) {
  stop()
  replayRequest.value = undefined
  error.value = answer.value = ''
  feedback.value = undefined
  checking.value = discard.value = false
  checks.value = []
  card.value = next
  if (!next) resetScope()
  nextTick(() => { if (scroll.value) scroll.value.scrollTop = 0 })
}
function replay(next:Card) {
  if (busy.value || (!feedback.value && answer.value.trim())) {
    replayRequest.value = next
    nextTick(() => { if (scroll.value) scroll.value.scrollTop = 0 })
  } else reset(next)
}
defineExpose({replay})
function startLocal() {
  const src = pool.value[0]
  if (!src || busy.value) return
  const variants = attempts.value.filter(({card:c})=> !c.ai && c.sources[0].path===src.path &&
    c.sources[0].start===src.start && c.difficulty===difficulty.value)
  reset({...localQuestion(src,difficulty.value,variants.length),sources:[src],ai:false,difficulty:difficulty.value})
}
function finish(result:Review) {
  const current = card.value
  if (!current || feedback.value) return
  const savedAnswer = answer.value.trim()
  feedback.value = result
  checking.value = discard.value = false
  attempts.value = [...attempts.value, {card:current,answer:savedAnswer,review:result}]
  const scores = breakdown.value.map(part => part.label+' '+part.value+'/'+part.max).join(' · ')
  emit('practice',{ question:current.question, answer:savedAnswer, score:result.score,
    anchor:anchorOf(current.sources[0]), replay:replayInfo(current),
    feedback:(current.ai ? 'AI 点评 · ' : '')+(scores ? scores+'\n' : '')+result.feedback+'\n'+result.points.join('\n')+
      (result.follow_up ? '\n追问 · '+result.follow_up : '') })
  nextTick(() => { if (scroll.value) scroll.value.scrollTop = 0 })
}
async function askModel() {
  if (busy.value || !canUseModel.value || !sources.value.length || feedback.value) return
  const current = card.value
  const excerpts = sources.value
  const level = current?.difficulty ?? difficulty.value
  if (current && (!current.ai || !answer.value.trim())) return
  const controller = new AbortController()
  pending = controller
  busy.value = true
  error.value = ''
  const payload = { sources:excerpts, focus_id:excerpts[0].id, difficulty:level,
    ...(current ? {mode:'review',question:current.question,answer:answer.value.trim()} : {mode:'question'}) }
  try {
    const data = await api<Review|Challenge>('/projects/interview',{
      method:'POST',signal:controller.signal,body:JSON.stringify(payload),
    })
    if (pending !== controller) return
    if ('question' in data) reset({...data,sources:excerpts,ai:true,difficulty:level})
    else finish(data)
  } catch (e) {
    if (pending === controller) error.value = e instanceof Error ? e.message : '请求未完成，稍后可重试。'
  } finally {
    if (pending === controller) { busy.value = false; pending = undefined }
  }
}
function follow() {
  if (!card.value?.ai || !feedback.value?.follow_up) return
  reset({...card.value,follow:true,question:feedback.value.follow_up,source_ids:feedback.value.source_ids})
}
function leave() {
  if (!feedback.value && answer.value.trim() && !discard.value) discard.value = true
  else reset()
}
function address(item:Anchor) {
  return item.path+' · L'+item.start+(item.start===item.end ? '' : '–'+item.end)
}
</script>

<template>
  <section v-if="active" ref="scroll" class="interview" aria-label="源码面试训练">
    <div class="interview-inner">
      <header class="row spread">
        <span class="kicker"><GraduationCap :size="18"/>源码面试</span>
        <div v-if="stats.rounds.length" class="progress-copy">
          本次已答 {{stats.rounds.length}} 题 · 待重练 {{stats.retry.length}} 题
        </div>
      </header>
      <div v-if="stats.rounds.length" class="progress" role="progressbar" aria-label="本次达到 70 分的题目"
        :aria-valuemax="stats.rounds.length" :aria-valuenow="stats.passed">
        <span :style="{width:stats.passed/stats.rounds.length*100+'%'}"/>
      </div>

      <div v-if="replayRequest" class="notice" role="alert">
        <p>{{busy?'正在请求模型，切换会停止等待。':'切换题目会放弃当前草稿。'}}要重练记忆中的题目吗？</p>
        <div class="row">
          <button class="button small" @click="reset(replayRequest)">切换到原题</button>
          <button class="text-btn" @click="replayRequest=undefined">保留当前题目</button>
        </div>
      </div>
      <template v-if="!card">
        <h1>拿项目里的代码，练一次面试</h1>
        <p>先自己说一遍，再对照源码找出漏掉的细节。选中几行代码，也能专门练这一段。</p>
        <small>{{remember?'完成后会保存到本机的项目学习记忆。':'当前仅保留本次练习。要跨次回顾，请在提交前开启「学习记忆」。'}}</small>
        <fieldset :disabled="busy">
          <legend>出题范围</legend>
          <div class="row">
            <button v-for="item in scopes" :key="item.id" class="chip" :aria-pressed="scope===item.id"
              :disabled="item.disabled" @click="scope=item.id">{{item.label}}</button>
          </div>
          <div class="scope-copy">
            <template v-if="scope==='project'">从入口、实现和项目说明中选取代表片段</template>
            <template v-else-if="scope==='selection' && selected">{{address(selected)}}</template>
            <template v-else>{{path}} · 按行抽取代表片段</template>
          </div>
        </fieldset>
        <fieldset :disabled="busy">
          <legend>这次练什么？</legend>
          <div class="choices">
            <button v-for="level in levels" :key="level.id" class="level" :aria-pressed="difficulty===level.id"
              @click="difficulty=level.id"><span>{{level.label}}<Check v-if="difficulty===level.id" :size="15"/></span>
              <small>{{level.tip}}</small></button>
          </div>
        </fieldset>
      </template>

      <article v-else>
        <div class="row spread">
          <span class="badge">{{card.ai?'AI 面试':'本地自评'}} · {{label.label}}{{card.follow?' · 追问':''}}</span>
          <button v-if="!busy && !feedback" class="text-btn" @click="leave">{{discard?'放弃草稿并重新选题':'重新选题'}}</button>
        </div>
        <h2 class="question">{{card.question}}</h2>
        <div class="row references">
          <button v-for="item in citations" :key="item.id" class="citation" @click="emit('jump',anchorOf(item))">
            <FileCode2 :size="14"/>{{address(item)}}
          </button>
        </div>
        <details v-if="!feedback" class="evidence">
          <summary>在这里看题目源码</summary>
          <div v-for="item in citations" :key="item.id">
            <small>{{item.path}}</small>
            <pre><span v-for="(line,i) in item.text.split('\n')" :key="i"><b>{{item.start+i}}</b>{{line}}&#10;</span></pre>
          </div>
        </details>
        <template v-if="!feedback && !checking">
          <label for="practice-answer">我的回答</label>
          <textarea id="practice-answer" v-model="answer" rows="6" maxlength="4000" :disabled="busy"
            placeholder="先说结论，再用具体的条件、调用或返回值说明原因。" @input="discard=false"/>
          <div class="counter">{{answer.length}} / 4000</div>
          <button v-if="!card.ai" class="button primary" :disabled="!answer.trim()" @click="checking=true">
            对照源码自评 <ArrowRight :size="15"/>
          </button>
        </template>
        <template v-else>
          <details class="response" :open="checking">
            <summary>我的回答</summary><p>{{answer}}</p>
          </details>
          <section v-if="checking && !feedback" class="results">
            <h3>刚才说到了哪几点？</h3>
            <p>对照源码，勾选回答中实际覆盖的要点。每项权重相同，可以全部留空。</p>
            <label v-for="(point,i) in rubric" :key="i" class="rubric">
              <input v-model="checks" type="checkbox" :value="i"/>{{point}}
            </label>
            <div class="row">
              <button class="button primary" @click="finish(selfReview(card,checks))">记录自评</button>
              <button class="text-btn" @click="checking=false">修改回答</button>
            </div>
          </section>
          <section v-if="feedback" class="results" aria-live="polite">
            <div class="row spread">
              <h3>{{card.ai?'AI 点评':'自评结果'}}</h3>
              <span class="score">{{feedback.score}} <small>/ 100</small></span>
            </div>
            <dl v-if="breakdown.length" class="breakdown" aria-label="分项得分">
              <div v-for="part in breakdown" :key="part.label" :style="{'--fill':part.value / part.max * 100 + '%'}">
                <dt>{{part.label}}</dt>
                <dd>{{part.value}} <small>/ {{part.max}}</small></dd>
              </div>
            </dl>
            <p>{{feedback.feedback}}</p>
            <h3>{{card.ai?'参考要点':'对照清单'}}</h3>
            <ul><li v-for="(point,i) in feedback.points" :key="i">{{point}}</li></ul>
            <p v-if="feedback.follow_up" class="follow"><CornerDownRight :size="15"/> 追问 · {{feedback.follow_up}}</p>
            <small v-if="card.ai">模型评分仅供练习参考，点题目下方的行号核对事实。</small>
          </section>
          <div v-if="feedback" class="row result-actions">
            <button v-if="feedback.follow_up && canUseModel" class="button primary" @click="follow">继续追问 <ArrowRight :size="14"/></button>
            <button class="button" @click="reset(card)"><RotateCcw :size="14"/>重答这题</button>
            <button class="text-btn" @click="reset()">换一道题 <ArrowRight :size="14"/></button>
          </div>
        </template>
      </article>

      <p v-if="!sources.length" class="notice">暂时没有可用片段，请等待选区检索完成，或缩小选区、改选其他范围。</p>
      <section v-if="sharing" class="sharing">
        <details>
          <summary>查看将发送的 {{sources.length}} 段源码{{card?'、题目和回答':''}}</summary>
          <SourcePreview :sources="sources" :prompt="card ? card.question+'\n'+answer : undefined"/>
        </details>
        <small>{{model?.model}} · {{model?.base_url}} · 使用答疑模型，可能产生费用。</small>
      </section>
      <p v-if="error" class="notice" role="alert">{{error}}</p>
      <div v-if="busy" class="row wait" role="status">
        <LoaderCircle class="spin" :size="16"/>{{card?'正在对照源码点评…':'正在根据源码出题…'}}
        <button class="text-btn" @click="stop">停止等待</button>
      </div>
      <div v-else-if="!card" class="row">
        <button v-if="canUseModel" class="button primary" :disabled="!pool.length" @click="askModel">
          <Sparkles :size="15"/>让 AI 出题
        </button>
        <button class="button" :class="{primary:!canUseModel}" :disabled="!pool.length" @click="startLocal">
          <BookOpen :size="15"/>开始本地练习
        </button>
      </div>
      <button v-else-if="sharing" class="button primary" :disabled="!answer.trim()" @click="askModel">提交 AI 点评</button>
      <p v-if="!card && !busy" class="fine">本地练习按源码特征生成问题，由你对照要点自评，无需发送代码。</p>
      <div v-if="!canUseModel && (!card || card.ai && !feedback)" class="fine">
        <span v-if="localOnly">当前为「只检索」模式。要用 AI，请先在项目问答栏切换模式。</span>
        <button v-else class="text-btn" @click="emit('settings')">配置答疑模型，启用 AI 出题和点评 <ArrowRight :size="14"/></button>
      </div>

      <section v-if="!card && stats.rounds.length" class="history">
        <h3>本次训练</h3>
        <p>按每题最近一次评分统计，低于 70 分的题目优先重练。评分仅供参考。</p>
        <button v-for="(item,i) in [...stats.retry,...stats.rounds.filter(row=>row.review.score>=70)]" :key="i"
          class="history-row" :disabled="busy || item.card.ai && !canUseModel" @click="reset(item.card)">
          <span :class="{weak:item.review.score<70}">{{item.review.score}} 分</span>
          <span>{{item.card.question}}<small>{{item.card.ai?'AI 点评':'本地自评'}} · {{item.card.sources[0].path}}</small></span>
          <span>重练 <RotateCcw :size="13"/></span>
        </button>
      </section>
    </div>
  </section>
</template>
<style scoped src="./interview.css"></style>
