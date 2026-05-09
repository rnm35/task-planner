/* eslint-disable react/prop-types */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "../ui/button";
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { updateBoard } from "@/http/api";
import { Label } from "../ui/label";
import { Input } from "../ui/input";
import { useEffect, useRef } from "react";

const EditBoardDialogContent = ({ id, board_name, setIsEditDialogOpen }) => {
  const mutateFun = (data) => {
    return updateBoard(id, data);
  };
  const nameRef = useRef();
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: mutateFun,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["boards"] });
      setIsEditDialogOpen(false);
    },
  });

  const handleEdit = () => {
    mutation.mutate({ name: nameRef.current.value });
  };

  useEffect(() => {
    nameRef.current.value = board_name;
  }, []);
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Edit Board</DialogTitle>
      </DialogHeader>
      <div>
        <Label htmlFor="name">Board Name</Label>
        <Input
          ref={nameRef}
          id="name"
          placeholder="i.e Web Development"
          className="col-span-3 mt-3"
          autoFocus={false}
        />
      </div>
      <DialogFooter>
        <DialogClose asChild>
          <Button variant="outline">Cancel</Button>
        </DialogClose>
        <Button onClick={handleEdit} className="text-white">
          Update
        </Button>
      </DialogFooter>
    </DialogContent>
  );
};

export default EditBoardDialogContent;
