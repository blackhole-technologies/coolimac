// A small Go site, standard library only. It listens on every address and reports what it could reach.
package main

import (
	"fmt"
	"net/http"
	"os"
)

func attempt(err error) string {
	if err != nil {
		return "refused"
	}
	return "ALLOWED"
}

func main() {
	_, usersErr := os.ReadDir("/Users")
	outsideErr := os.WriteFile("/private/tmp/coolimac-example-outside", []byte("x"), 0o600)
	insideErr := os.WriteFile(os.Getenv("TMPDIR")+"/inside", []byte("x"), 0o600)
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("content-type", "text/html; charset=utf-8")
		fmt.Fprintf(w, `<!doctype html><title>Go site</title><body style="font-family:-apple-system,sans-serif;margin:3rem"><h1>Go site example</h1><p>Built and running, sealed.</p><table border="1" cellpadding="6"><tr><td>list /Users</td><td>%s</td></tr><tr><td>write outside its own folder</td><td>%s</td></tr><tr><td>write inside its own folder</td><td>%s</td></tr></table></body>`, attempt(usersErr), attempt(outsideErr), attempt(insideErr))
	})
	fmt.Println("go-site started")
	http.ListenAndServe(":"+os.Getenv("PORT"), nil)
}
