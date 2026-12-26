use tsrs_ast::Kind;

use crate::syntax::*;

const GENERICS_THAT_ONLY_HOLD_VALUES: &str = " Array ReadonlyArray Promise PromiseLike Awaited Map ReadonlyMap WeakMap \
    Set ReadonlySet Record Partial Required Readonly Pick Omit Exclude Extract NonNullable Iterable Iterator \
    IterableIterator AsyncIterable Generator AsyncGenerator NoInfer Parameters ReturnType Ref ShallowRef ComputedRef \
    WritableComputedRef MaybeRef MaybeRefOrGetter PropType Reactive UnwrapRef FC FunctionComponent ComponentType PropsWithChildren \
    PropsWithoutRef PropsWithRef RefObject MutableRefObject Dispatch SetStateAction Reducer ComponentProps \
    Context Signal WritableSignal BehaviorSubject ReplaySubject Subject Observable ";

const FUNCTIONS_THAT_KEEP_WHAT_THEY_GET: &str = " Array Map Set WeakMap Promise ref shallowRef computed reactive \
    shallowReactive defineProps withDefaults defineEmits defineModel toRef useState useRef useMemo useCallback \
    useReducer memo forwardRef createContext createRef useContext useDeferredValue createSignal signal \
    BehaviorSubject ReplaySubject Subject ";

const FUNCTIONS_THAT_CHECK_WHAT_THEY_GET: &str =
	" map flatMap reduce reduceRight create createStore createWithEqualityFn ";

fn is_listed(list: &str, name: &str) -> bool {
	!name.is_empty() && list.split_whitespace().any(|known| known == name)
}

pub fn only_holds_values(generic: &str) -> bool {
	is_listed(GENERICS_THAT_ONLY_HOLD_VALUES, generic)
}

pub fn keeps_what_it_gets(call: N) -> bool {
	is_listed(FUNCTIONS_THAT_KEEP_WHAT_THEY_GET, callee_name(callee_of(call)))
}

pub fn checks_what_it_gets(call: N) -> bool {
	is_listed(FUNCTIONS_THAT_CHECK_WHAT_THEY_GET, callee_name(callee_of(call)))
}

pub fn untyped_calls_in(value: N) -> impl Iterator<Item = N> {
	sources_of(value)
		.into_iter()
		.filter(|&source| is_call(source) && source.type_arguments().is_empty() && !keeps_what_it_gets(source))
}

pub fn loads_with_own_function(call: N) -> bool {
	let options = call.arguments().first().filter(|&&first| is(first, Kind::ObjectLiteralExpression));
	options.is_some_and(|options| {
		options.properties().iter().any(|&property| matches!(name_of(property), "queryFn" | "mutationFn"))
	})
}
