<script lang="ts">
  import { api, type CourseSummary } from "./api.ts";
  import Checks from "./pages/Checks.svelte";
  import Course from "./pages/Course.svelte";
  import Courses from "./pages/Courses.svelte";
  import Reviews from "./pages/Reviews.svelte";
  import Unit from "./pages/Unit.svelte";

  let route = $state(read());
  let course = $state<CourseSummary>();
  let fault = $state("");

  function read() {
    const [id = "", page = "", unit = ""] = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
    return { id, page, unit };
  }
  async function load(id: string) {
    fault = "";
    try { const c = await api<CourseSummary>(`courses/${id}`); if (route.id === id) course = c; } catch (e) { fault = (e as Error).message; }
  }
  $effect(() => { const id = route.id; if (id) load(id); else course = undefined; });
  $effect(() => { document.title = course?.title ?? "Learning system"; });
</script>

<svelte:window onhashchange={() => { route = read(); scrollTo(0, 0); }} />

<header class="bar">
  <div class="wide">
    <a class="brand" href="#/{course?.id ?? ''}">{course?.title ?? "Learning system"}</a>
    {#if course}
      <nav aria-label="Course">
        <a href="#/{course.id}" aria-current={!route.page ? "page" : undefined}>Units</a>
        <a href="#/{course.id}/checks" aria-current={route.page === "checks" ? "page" : undefined}>Setup and checks</a>
        <a href="#/{course.id}/reviews" aria-current={route.page === "reviews" ? "page" : undefined}>Set aside</a>
      </nav>
    {/if}
  </div>
</header>
<main class="wide">
  {#if fault}
    <section class="panel"><h1>This course could not be opened</h1><p class="gap">{fault}</p><p class="gap"><a class="button" href="#/">All courses</a></p></section>
  {:else if !route.id}
    <Courses />
  {:else if course && course.id === route.id}
    {#if route.page === "checks"}<Checks {course} refresh={() => load(route.id)} />
    {:else if route.page === "reviews"}<Reviews {course} />
    {:else if route.page === "unit"}{#key route.unit}<Unit {course} id={route.unit} refresh={() => load(route.id)} />{/key}
    {:else}<Course {course} />{/if}
  {/if}
</main>
